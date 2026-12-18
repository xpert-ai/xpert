import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { createResourceCardContent } from '@xpert-ai/contracts'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { GroupAccessService } from '../../../chat-group/group-access.service'
import { GroupParticipant } from '../../../chat-group/group.entity'
import { GroupMessagesService } from '../../../chat-group/group-messages.service'
import { GroupOutboxService } from '../../../chat-group/group-outbox.service'
import { groupDisplayBlock } from '../../../chat-group/group-display'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { ChatMessage } from '../../../chat-message/chat-message.entity'
import { GroupWorkbenchGuard } from '../group-workbench.guard'
import { GroupCardsService } from './group-cards.service'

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
    const original = createResourceCardContent({
        resource: { namespace: 'warehouse', type: 'observation', id: 'item' },
        title: 'Private original',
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
    const runtime = { id: sender.runtimeConversationId, threadId: sender.runtimeThreadId, projectId: null }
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
    const module = await Test.createTestingModule({
        providers: [
            GroupCardsService,
            { provide: DataSource, useValue: { manager, getRepository } },
            {
                provide: GroupAccessService,
                useValue: {
                    authorize: async () => ({ group, actor, scope }),
                    assistant: async (id: string) => ({ ...assistant, id }),
                    user: jest.fn()
                }
            },
            {
                provide: GroupWorkbenchGuard,
                useValue: { resolve: async () => ({ assistantId: sender.subjectId, projectId: null }) }
            },
            {
                provide: ViewExtensionService,
                useValue: { getViewManifest: async () => ({ source: { plugin: 'inventory' } }) }
            },
            { provide: CommandBus, useValue: { execute: refresh } },
            { provide: GroupMessagesService, useValue: { publish } },
            { provide: GroupOutboxService, useValue: { flush } }
        ]
    }).compile()
    const service = module.get(GroupCardsService)
    const body = { cardId: card.id, recipientId: recipient.id }
    const prepare = async () => {
        const result = await service.review(group.id, message.id, body)
        if (!('ticket' in result)) throw Error('missing preview')
        return result
    }
    const send = (ticket: string) => service.submit(group.id, message.id, { ...body, ticket, confirmed: true })
    return {
        group,
        message,
        body,
        prepare,
        send,
        service,
        publish,
        flush,
        lookup,
        scope,
        refresh,
        participants,
        assistant,
        fresh,
        manager
    }
}

describe('viewer-bound group card actions', () => {
    it('uses the authorized sequence and refreshed resource without sending a preview', async () => {
        const f = await fixture()
        const prepared = await f.prepare()
        expect(prepared.text).toContain('42')
        expect(prepared.text).toContain('Current · Confirmed')
        expect(prepared.text).not.toContain('Private')
        expect(f.lookup).toHaveBeenCalledTimes(2)
        expect(f.lookup).toHaveBeenCalledWith({ ...f.scope, id: f.message.id, conversationId: f.group.id, role: 'ai' })
        expect(f.refresh).toHaveBeenCalledWith(expect.objectContaining({ requiredPlugin: 'inventory' }))
        expect(f.publish).not.toHaveBeenCalled()
        expect(f.flush).not.toHaveBeenCalled()
        await expect(f.send(prepared.ticket)).resolves.toMatchObject({ status: 'accepted' })
        expect(f.publish).toHaveBeenCalledTimes(1)
        expect(f.publish.mock.calls[0][2].text).toBe(prepared.text)
        expect(f.flush).toHaveBeenCalledTimes(1)
    })
    it.each(['audience', 'publication', 'resource', 'sequence'])(
        'invalidates a preview after a change to %s',
        async (change) => {
            const f = await fixture()
            const { ticket } = await f.prepare()
            if (change === 'audience') f.participants.push({ ...f.participants[0], id: randomUUID() })
            if (change === 'publication') f.assistant.publishAt = new Date()
            if (change === 'resource') f.fresh.data.description = 'Updated'
            if (change === 'sequence') f.message.sequence++
            await expect(f.send(ticket)).resolves.toEqual({ status: 'unavailable' })
            expect(f.publish).not.toHaveBeenCalled()
        }
    )
    it('never accepts a client-selected resource or an unrecognized public card', async () => {
        const f = await fixture()
        for (const body of [{ cardId: f.body.cardId, selectionId: 'private' }, { cardId: 'wrong' }])
            await expect(f.service.resolve(f.group.id, f.message.id, body)).resolves.toEqual({ status: 'unavailable' })
        expect(f.refresh).not.toHaveBeenCalled()
    })
    it('preserves acceptance after a transport outage but never replays ambiguous writes', async () => {
        const f = await fixture()
        f.flush.mockRejectedValueOnce(new Error('transport down'))
        await expect(f.send((await f.prepare()).ticket)).resolves.toMatchObject({ status: 'accepted' })
        f.publish.mockRejectedValueOnce(new Error('commit status unknown'))
        await expect(f.send((await f.prepare()).ticket)).resolves.toEqual({ status: 'unknown' })
        expect(f.publish).toHaveBeenCalledTimes(2)
        expect(f.flush).toHaveBeenCalledTimes(1)
    })
})
