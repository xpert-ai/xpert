import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import {
    ApiKeyBindingType,
    SecretTokenBindingType,
    createResourceCardContent,
    resourceCardActionId,
    type ResourceCardActionDeclaration,
    type ResourceCardActionOperation,
    type ResourceCardActionRequest
} from '@xpert-ai/contracts'
import { buildApiKeyPrincipal, ViewExtensionService } from '@xpert-ai/server-core'
import { GroupAccessService } from '../../chat-group/group-access.service'
import { GroupParticipant } from '../../chat-group/group.entity'
import { GroupMessagesService } from '../../chat-group/group-messages.service'
import { GroupOutboxService } from '../../chat-group/group-outbox.service'
import { groupDisplayBlock } from '../../chat-group/group-display'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { GroupWorkbenchGuard } from '../groups/group-workbench.guard'
import {
    RequestContext,
    ResourceCardActionProviderRegistry,
    type ResourceCardActionContext
} from '@xpert-ai/plugin-sdk'
import { ResourceCardActionGateway } from './action-gateway.service'
import { ResourceCardActionReceipts } from './action-receipts.service'
import { ResourceCardReview } from './group-review.service'
import { ResourceCardSource } from './source.service'
import { result } from './action-result'

async function fixture() {
    const group = { id: randomUUID() }
    const actor = { id: randomUUID(), kind: 'user', subjectId: randomUUID() }
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
    const member = () => ({
        id: randomUUID(),
        kind: 'assistant',
        subjectId: randomUUID(),
        runtimeConversationId: randomUUID(),
        runtimeThreadId: randomUUID()
    })
    const sender = member()
    const recipient = member()
    const participants = [actor, sender, recipient]
    const operations: ResourceCardActionOperation[] = ['refresh', 'quote', 'review', 'confirm']
    const actions: ResourceCardActionDeclaration[] = operations.map((op) => ({
        id: resourceCardActionId('inventory', op),
        title: { en_US: op },
        execution: 'server',
        target: 'resource-card',
        confirmation: op === 'confirm' ? 'human' : 'none'
    }))
    const original = createResourceCardContent({
        resource: { namespace: 'warehouse', type: 'observation', id: 'item' },
        title: 'Private original',
        actions,
        revision: 7,
        description: 'Private detail',
        open: { target: 'workbench.view', viewKey: 'warehouse__stock', selectionId: 'item' }
    })
    const card = groupDisplayBlock(original)!
    const origin = { id: randomUUID(), executionId: randomUUID(), content: [original] }
    const message = {
        id: randomUUID(),
        sequence: 42,
        content: [card],
        groupPublicationId: 'display:' + origin.id,
        groupCommunication: {
            intent: 'message',
            senderId: sender.id,
            recipientIds: [],
            rootMessageId: randomUUID(),
            rootUserId: actor.subjectId,
            hop: 1
        }
    }
    const runtime = {
        ...scope,
        xpertId: sender.subjectId,
        purpose: 'group_assistant_runtime',
        id: sender.runtimeConversationId,
        threadId: sender.runtimeThreadId,
        projectId: null
    }
    const lookup = jest.fn(async ({ id }: { id: string }) =>
        id === message.id ? message : id === origin.id ? origin : null
    )
    const getRepository = (entity: unknown) => {
        if (entity === ChatMessage) return { findOneBy: lookup }
        if (entity === GroupParticipant)
            return { findOneBy: async ({ id }: { id: string }) => participants.find((item) => item.id === id) }
        if (entity === ChatConversation) return { findOneBy: async ({ id }: { id: string }) => ({ ...runtime, id }) }
        throw Error('unexpected repository')
    }
    const manager = { findBy: jest.fn(async () => participants) }
    const assistant = { id: recipient.subjectId, publishAt: new Date(100000) }
    const fresh = { ...original, data: { ...original.data, title: 'Current', description: 'Confirmed' } }
    const refresh = jest.fn(async () => [fresh])
    const publish = jest.fn().mockResolvedValue({ id: randomUUID() })
    const flush = jest.fn().mockResolvedValue(undefined)
    const execute = jest.fn(async ({ request }: ResourceCardActionContext) => ({
        ...result(request, 'success'),
        revision: 7,
        data: { text: 'Current · Confirmed' }
    }))
    const resolve = jest.fn().mockReturnValue({ execute })
    const manifests = jest.fn().mockResolvedValue([{ key: 'warehouse__stock', source: { plugin: 'inventory' } }])
    const queries = jest.fn().mockResolvedValue({ ...runtime, purpose: 'private' })
    const principal = { ...scope, userId: actor.subjectId }
    const module = await Test.createTestingModule({
        providers: [
            ResourceCardSource,
            ResourceCardReview,
            ResourceCardActionGateway,
            {
                provide: ResourceCardActionReceipts,
                useValue: {
                    once: (
                        _principal: unknown,
                        _request: unknown,
                        _digest: unknown,
                        _ticket: unknown,
                        invoke: () => Promise<unknown>
                    ) => invoke()
                }
            },
            { provide: ResourceCardActionProviderRegistry, useValue: { resolve } },
            { provide: QueryBus, useValue: { execute: queries } },
            { provide: DataSource, useValue: { manager, getRepository } },
            {
                provide: GroupAccessService,
                useValue: {
                    scope: () => principal,
                    authorize: async () => ({ group, actor, scope }),
                    assistant: async (id: string) => ({ ...assistant, id }),
                    user: jest.fn()
                }
            },
            {
                provide: GroupWorkbenchGuard,
                useValue: {
                    resolve: async () => ({
                        assistantId: sender.subjectId,
                        conversationId: runtime.id,
                        projectId: null
                    })
                }
            },
            {
                provide: ViewExtensionService,
                useValue: { listSlotViews: manifests }
            },
            { provide: CommandBus, useValue: { execute: refresh } },
            { provide: GroupMessagesService, useValue: { publish } },
            { provide: GroupOutboxService, useValue: { flush } }
        ]
    }).compile()
    const gateway = module.get(ResourceCardActionGateway)
    const submit = (
        op: ResourceCardActionOperation,
        input: Record<string, unknown> = {},
        additional: Partial<ResourceCardActionRequest> = {}
    ) =>
        gateway.submit({
            protocolVersion: 1,
            actionId: resourceCardActionId('inventory', op),
            groupId: group.id,
            cardId: card.id,
            messageId: message.id,
            expectedRevision: 7,
            requestId: randomUUID(),
            idempotencyKey: randomUUID(),
            input,
            ...additional
        })
    const prepare = async () => {
        const receipt = await submit('review', { recipientId: recipient.id })
        expect(receipt.outcome).toBe('success')
        const { text, ticket } = receipt.data ?? {}
        if (typeof text !== 'string' || typeof ticket !== 'string') throw Error('missing preview')
        return { text, ticket }
    }
    const send = (ticket: string) => submit('confirm', { ticket, recipientId: recipient.id, confirmed: true })
    return {
        group,
        recipient,
        message,
        submit,
        prepare,
        send,
        resolve,
        execute,
        principal,
        publish,
        flush,
        lookup,
        scope,
        refresh,
        participants,
        assistant,
        fresh,
        manifests,
        original,
        runtime,
        queries
    }
}

describe('ResourceCard action admission and dispatch', () => {
    afterEach(() => jest.restoreAllMocks())
    it('resolves the active group, authorized original, installed owner and current viewer before preparing', async () => {
        const f = await fixture()
        const prepared = await f.prepare()
        expect(prepared.text).toContain('42')
        expect(prepared.text).toContain('Current · Confirmed')
        expect(prepared.text).not.toContain('Private')
        expect(f.lookup).toHaveBeenCalledTimes(2)
        expect(f.lookup).toHaveBeenCalledWith({ ...f.scope, id: f.message.id, conversationId: f.group.id, role: 'ai' })
        expect(f.refresh).toHaveBeenCalledWith(expect.objectContaining({ requiredPlugin: 'inventory' }))
        expect(f.resolve).toHaveBeenCalledWith(
            'inventory:resource-card.review',
            f.original.data.resource,
            'inventory',
            f.scope.organizationId
        )
        expect(f.execute).toHaveBeenCalledWith(expect.objectContaining({ principal: f.principal, card: f.fresh.data }))
        expect(f.publish).not.toHaveBeenCalled()
        expect(f.flush).not.toHaveBeenCalled()
        await expect(f.send(prepared.ticket)).resolves.toMatchObject({
            outcome: 'success',
            messageKey: 'resourceCard.actions.accepted'
        })
        expect(f.publish).toHaveBeenCalledTimes(1)
        expect(f.publish.mock.calls[0][2].text).toBe(prepared.text)
        expect(f.execute.mock.calls[1][0].request.input).toEqual({ recipientId: f.recipient.id, confirmed: true })
        expect(f.flush).toHaveBeenCalledTimes(1)
    })
    it.each(['audience', 'publication', 'resource', 'sequence', 'text', 'signature'])(
        'invalidates a preview after a change to %s',
        async (change) => {
            const f = await fixture()
            let { ticket } = await f.prepare()
            if (change === 'audience') f.participants.push({ ...f.participants[0], id: randomUUID() })
            if (change === 'publication') f.assistant.publishAt = new Date()
            if (change === 'resource') f.fresh.data.description = 'Updated'
            if (change === 'sequence') f.message.sequence++
            if (change === 'signature') ticket = ticket.slice(0, -1) + 'x'
            if (change === 'text')
                f.execute.mockImplementationOnce(async ({ request }) => ({
                    ...result(request, 'success'),
                    revision: 7,
                    data: { text: 'Different' }
                }))
            await expect(f.send(ticket)).resolves.toMatchObject({ outcome: change === 'text' ? 'stale' : 'forbidden' })
            expect(f.publish).not.toHaveBeenCalled()
        }
    )
    it('does not accept a client-selected resource, cross-scope references, or unconfirmed writes', async () => {
        const f = await fixture()
        for (const fields of [
            { cardId: 'wrong' },
            { messageId: randomUUID() },
            { conversationId: randomUUID() },
            { assistantId: randomUUID() }
        ])
            await expect(f.submit('refresh', {}, fields)).resolves.toMatchObject({ outcome: 'forbidden' })
        expect(f.refresh).not.toHaveBeenCalled()
        await expect(f.submit('refresh', { selectionId: 'private' })).resolves.toMatchObject({ outcome: 'invalid' })
        await expect(
            f.submit('confirm', { ticket: 'bad', recipientId: f.recipient.id, confirmed: false })
        ).resolves.toMatchObject({ outcome: 'invalid' })
        expect(f.execute).not.toHaveBeenCalled()
    })
    it('requires an offered action, matching revision and visible owner', async () => {
        const f = await fixture()
        await expect(f.submit('quote', {}, { expectedRevision: 6 })).resolves.toMatchObject({ outcome: 'stale' })
        f.manifests.mockResolvedValueOnce([
            { key: 'warehouse__stock', source: { plugin: 'inventory' }, visible: false }
        ])
        await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'forbidden' })
        f.resolve.mockReturnValueOnce(undefined)
        await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'forbidden' })
        f.fresh.data.actions = []
        await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'forbidden' })
        f.fresh.data.actions = f.original.data.actions
        f.original.data.actions = []
        await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'forbidden' })
        expect(f.execute).not.toHaveBeenCalled()
    })
    it('returns only navigation and an authorized summary to a group viewer', async () => {
        const f = await fixture()
        const outcome = await f.submit('refresh', {}, { expectedRevision: undefined })
        expect(outcome.data).toEqual({ open: f.fresh.data.open, text: 'Current · Confirmed' })
        expect((await f.submit('quote')).data).toEqual({ text: 'Current · Confirmed' })
        expect(f.publish).not.toHaveBeenCalled()
    })
    it('resolves personal cards after checking private conversation access and rejects group runtimes', async () => {
        const f = await fixture()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(f.scope.tenantId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(f.principal.userId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(f.scope.organizationId)
        const scope = {
            groupId: undefined,
            conversationId: f.runtime.id,
            messageId: f.message.groupPublicationId.slice(8),
            cardId: f.original.id
        }
        await expect(f.submit('refresh', {}, scope)).resolves.toMatchObject({
            outcome: 'success',
            data: { card: f.fresh.data }
        })
        expect(f.queries).toHaveBeenCalled()
        f.queries.mockResolvedValueOnce(f.runtime)
        await expect(f.submit('refresh', {}, scope)).resolves.toMatchObject({ outcome: 'forbidden' })
        await expect(f.submit('review', { recipientId: f.recipient.id }, scope)).resolves.toMatchObject({
            outcome: 'forbidden'
        })
    })
    it('admits a delegated ChatKit user only in the intended private Assistant and grant scope', async () => {
        const f = await fixture()
        const { userId, tenantId, organizationId } = f.principal
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        const grant = buildApiKeyPrincipal(
            {
                id: randomUUID(),
                type: ApiKeyBindingType.ASSISTANT,
                entityId: f.runtime.xpertId,
                tenantId,
                organizationId,
                userId,
                createdById: userId,
                token: ''
            },
            { requestedOrganizationId: organizationId, requestedUserId: userId, principalType: 'client_secret' }
        )
        grant.clientSecretBindingType = SecretTokenBindingType.USER_XPERT
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(grant)
        const call = () =>
            f.submit(
                'refresh',
                {},
                {
                    groupId: undefined,
                    conversationId: f.runtime.id,
                    messageId: f.message.groupPublicationId.slice(8),
                    cardId: f.original.id
                }
            )
        await expect(call()).resolves.toMatchObject({ outcome: 'success' })
        grant.grantSource = { kind: 'project', projectId: randomUUID() }
        await expect(call()).resolves.toMatchObject({ outcome: 'forbidden' })
        grant.grantSource = { kind: 'conversation', conversationId: randomUUID(), requesterXpertId: randomUUID() }
        await expect(call()).resolves.toMatchObject({ outcome: 'forbidden' })
        grant.grantSource = { kind: 'assistant' }
        grant.resourceScope = { kind: 'assistant', xpertId: randomUUID() }
        await expect(call()).resolves.toMatchObject({ outcome: 'forbidden' })
        expect(f.execute).toHaveBeenCalledTimes(1)
    })
    it('preserves acceptance after a transport outage and reports ambiguous writes conservatively', async () => {
        const f = await fixture()
        f.flush.mockRejectedValueOnce(new Error('transport down'))
        await expect(f.send((await f.prepare()).ticket)).resolves.toMatchObject({ outcome: 'success' })
        f.publish.mockRejectedValueOnce(new Error('commit status unknown'))
        await expect(f.send((await f.prepare()).ticket)).resolves.toMatchObject({
            outcome: 'unknown',
            retryable: false
        })
        expect(f.publish).toHaveBeenCalledTimes(2)
        expect(f.flush).toHaveBeenCalledTimes(1)
    })
    it('rejects untrusted schema, malformed and mismatched handler receipts', async () => {
        const f = await fixture()
        for (const inputSchema of [{ type: 'bad-type' }, { $async: true, type: 'object' }]) {
            f.resolve.mockReturnValueOnce({ execute: f.execute, inputSchema })
            await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'invalid' })
        }
        f.resolve.mockReturnValueOnce({ execute: f.execute, inputSchema: { type: 'object', required: ['missing'] } })
        await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'invalid' })
        expect(f.execute).not.toHaveBeenCalled()
        f.resolve.mockReturnValueOnce({ execute: async () => ({ outcome: 'success' }) })
        await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'unknown', retryable: false })
        f.execute.mockImplementationOnce(async ({ request }) => ({
            ...result(request, 'success'),
            idempotencyKey: randomUUID(),
            revision: 7,
            data: { text: 'Wrong' }
        }))
        await expect(f.submit('quote')).resolves.toMatchObject({ outcome: 'unknown', retryable: false })
    })
})
