import { ChatConversationThreadService } from './conversation-thread.service'
import type { IXpert } from '@xpert-ai/contracts'
import { ForbiddenException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { HasProjectTaskConversationQuery } from '../xpert-project/queries/has-project-task-conversation.query'
import { ChatConversationService } from './conversation.service'
import { WorkbenchAssistantConversationNavigationService } from './workbench-assistant-conversation-navigation.service'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { XpertProjectXpertBindingService } from '../xpert-project/services/project-xpert-binding.service'

describe('WorkbenchAssistantConversationNavigationService', () => {
    const requester = createXpert('orchestrator-current', 'factory-orchestrator', {
        agentKey: 'Agent_Orchestrator',
        externalXpertIds: ['role-assistant-old']
    })
    const target = createXpert('role-assistant-current', 'equipment-diagnostics')
    const unrelated = createXpert('unrelated-assistant-current', 'unrelated')

    let conversationService: ChatConversationService
    let projectAccessService: XpertProjectAccessService
    let xpertBindingService: XpertProjectXpertBindingService
    let service: WorkbenchAssistantConversationNavigationService
    let threads: ChatConversationThreadService
    let visible: jest.Mock
    let requireThread: jest.Mock
    let assertAccess: jest.Mock
    let assertCanReadXpert: jest.Mock
    let resolveCurrentById: jest.Mock
    let taskProof: jest.Mock

    beforeEach(() => {
        assertAccess = jest.fn().mockResolvedValue({
            purpose: 'private',
            id: 'conversation-1',
            threadId: 'thread-1',
            xpertId: 'role-assistant-old',
            projectId: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'organization-1'
        })
        assertCanReadXpert = jest.fn().mockResolvedValue({
            project: { id: 'project-1', tenantId: 'tenant-1', organizationId: 'organization-1' },
            role: 'member'
        })
        resolveCurrentById = jest.fn(async (id: string) => {
            if (id === 'orchestrator-old' || id === requester.id) return requester
            if (id === 'role-assistant-old' || id === target.id) return target
            if (id === unrelated.id) return unrelated
            return null
        })
        conversationService = Object.assign(Object.create(ChatConversationService.prototype), { assertAccess })
        projectAccessService = Object.assign(Object.create(XpertProjectAccessService.prototype), {
            assertCanReadXpert
        })
        xpertBindingService = Object.assign(Object.create(XpertProjectXpertBindingService.prototype), {
            resolveCurrentById,
            isSameXpert: (left: IXpert, right: IXpert) => left.slug === right.slug
        })
        visible = jest.fn().mockResolvedValue({ items: [{ id: 'visible', role: 'human' }] })
        requireThread = jest.fn().mockResolvedValue({ conversationId: 'conversation-1', threadId: 'side' })
        threads = Object.assign(Object.create(ChatConversationThreadService.prototype), {
            findVisibleMessages: visible,
            requireByThreadId: requireThread
        })
        taskProof = jest.fn().mockResolvedValue(false)
        service = new WorkbenchAssistantConversationNavigationService(
            conversationService,
            projectAccessService,
            xpertBindingService,
            Object.assign(Object.create(QueryBus.prototype), { execute: taskProof }),
            threads
        )
    })

    it.each(['human', 'ai'])('preserves an authorized non-default branch and visible %s anchor', async (role) => {
        visible.mockResolvedValue({ items: [{ id: 'visible', role }] })
        await expect(
            service.resolve('conversation-1', requester.id, { threadId: 'side', messageId: 'visible' })
        ).resolves.toMatchObject({ threadId: 'side', messageId: 'visible' })
        expect(requireThread).toHaveBeenCalledWith('side')
        expect(visible).toHaveBeenCalledWith('side', { where: { id: 'visible' } })
    })

    it('uses the default branch when only a message anchor is provided', async () => {
        await expect(service.resolve('conversation-1', requester.id, { messageId: 'visible' })).resolves.toMatchObject({
            threadId: 'thread-1',
            messageId: 'visible'
        })
        expect(requireThread).toHaveBeenCalledWith('thread-1')
        expect(visible).toHaveBeenCalledWith('thread-1', { where: { id: 'visible' } })
    })

    it.each([
        { role: 'tool' },
        { role: 'system' },
        { role: 'human', messageEnvelope: { version: 1, presentation: 'runtime' } },
        { role: 'ai', messageEnvelope: { version: 2, presentation: 'message' } }
    ])('does not expose internal messages as navigation anchors: %j', async (message) => {
        visible.mockResolvedValue({ items: [{ id: 'visible', ...message }] })
        await expect(
            service.resolve('conversation-1', requester.id, { threadId: 'side', messageId: 'visible' })
        ).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('rejects a message outside the visible path even when the branch contains other messages', async () => {
        await expect(
            service.resolve('conversation-1', requester.id, { threadId: 'side', messageId: 'foreign' })
        ).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('rejects a thread belonging to another conversation', async () => {
        requireThread.mockResolvedValue({ conversationId: 'another' })
        await expect(service.resolve('conversation-1', requester.id, { threadId: 'side' })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        expect(visible).not.toHaveBeenCalled()
    })
    it('resolves canonical target Assistant, Project and thread from the authorized conversation', async () => {
        await expect(service.resolve('conversation-1', 'orchestrator-old')).resolves.toEqual({
            conversationId: 'conversation-1',
            threadId: 'thread-1',
            xpertId: 'role-assistant-current',
            projectId: 'project-1',
            isExternalAssistant: true
        })

        expect(assertAccess).toHaveBeenCalledWith('conversation-1')
        expect(requireThread).not.toHaveBeenCalled()
        expect(visible).not.toHaveBeenCalled()
        expect(assertCanReadXpert).toHaveBeenCalledWith('project-1', 'orchestrator-old')
        expect(assertCanReadXpert).toHaveBeenCalledWith('project-1', 'role-assistant-old')
        expect(resolveCurrentById).toHaveBeenCalledWith('role-assistant-old', {
            tenantId: 'tenant-1',
            organizationId: 'organization-1'
        })
    })

    describe('project directory reads', () => {
        const read = () => service.resolveProjectRead('conversation-1', unrelated.id, 'project-1')
        it('allows a member to browse an independent Assistant without authorizing delegation', async () => {
            const { resolution } = await read()
            expect(resolution).toMatchObject({ projectId: 'project-1', xpertId: target.id, isExternalAssistant: true })
            expect(requireThread).toHaveBeenCalledWith('thread-1')
            expect(assertCanReadXpert).toHaveBeenCalledWith('project-1', unrelated.id)
            expect(assertCanReadXpert).toHaveBeenCalledWith('project-1', 'role-assistant-old')
            expect(taskProof).not.toHaveBeenCalled()
            await expect(service.resolve('conversation-1', unrelated.id)).rejects.toBeInstanceOf(ForbiddenException)
        })
        it.each([
            { purpose: 'group' },
            { purpose: 'group_assistant_runtime' },
            { purpose: 'runtime' },
            { projectId: 'different' },
            { projectId: null },
            { organizationId: 'another' },
            { tenantId: 'another' }
        ])('denies a mismatched conversation %j', async (change) => {
            assertAccess.mockResolvedValueOnce({ ...(await assertAccess()), ...change })
            await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        })
        it('does not infer human membership from an Assistant principal', async () => {
            assertCanReadXpert.mockResolvedValue({ ...(await assertCanReadXpert()), role: 'assistant' })
            await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        })
        it('rejects a revoked target binding and a foreign thread', async () => {
            assertCanReadXpert
                .mockResolvedValueOnce(await assertCanReadXpert())
                .mockRejectedValueOnce(new ForbiddenException())
            await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
            requireThread.mockResolvedValueOnce({ conversationId: 'different' })
            await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        })
    })

    it('rejects a Project Assistant that is not connected to the requester Agent', async () => {
        assertAccess.mockResolvedValue({
            id: 'conversation-1',
            threadId: 'thread-1',
            xpertId: unrelated.id,
            projectId: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'organization-1'
        })

        await expect(service.resolve('conversation-1', requester.id)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('opens an independently bound Assistant only with exact persisted Project task evidence', async () => {
        taskProof.mockResolvedValue(true)
        await expect(service.resolve('conversation-1', unrelated.id)).resolves.toMatchObject({
            xpertId: target.id,
            projectId: 'project-1',
            isExternalAssistant: true
        })
        expect(taskProof).toHaveBeenCalledWith(
            new HasProjectTaskConversationQuery('project-1', 'conversation-1', unrelated.id, 'role-assistant-old')
        )
    })

    it('rechecks current membership and binding before consulting task evidence', async () => {
        taskProof.mockResolvedValue(true)
        assertCanReadXpert.mockRejectedValue(new ForbiddenException())
        await expect(service.resolve('conversation-1', unrelated.id)).rejects.toBeInstanceOf(ForbiddenException)
        expect(taskProof).not.toHaveBeenCalled()
    })

    it('does not use task evidence to navigate outside a Project', async () => {
        const conversation = await assertAccess()
        assertAccess.mockResolvedValue({ ...conversation, projectId: null })
        taskProof.mockResolvedValue(true)
        await expect(service.resolve('conversation-1', unrelated.id)).rejects.toBeInstanceOf(ForbiddenException)
        expect(taskProof).not.toHaveBeenCalled()
    })

    function useNestedChain() {
        const root = createXpert('root', 'root', { externalXpertIds: ['engineer'] })
        const engineer = createXpert('engineer', 'engineer', { externalXpertIds: [target.id] })
        const assistants = [root, engineer, target]
        resolveCurrentById.mockImplementation(async (id: string) =>
            id === 'role-assistant-old' ? target : (assistants.find((item) => item.id === id) ?? null)
        )
        return { root, engineer }
    }

    it('opens an authorized specialist conversation through required nested Assistant edges', async () => {
        const { root, engineer } = useNestedChain()
        await expect(service.resolve('conversation-1', root.id)).resolves.toMatchObject({
            xpertId: target.id,
            threadId: 'thread-1',
            isExternalAssistant: true
        })
        expect(assertCanReadXpert).toHaveBeenCalledWith('project-1', engineer.id)
        for (const call of resolveCurrentById.mock.calls) {
            expect(call[1]).toEqual({ tenantId: 'tenant-1', organizationId: 'organization-1' })
        }
    })

    it('does not traverse an intermediate Assistant outside the authorized Project', async () => {
        const { root, engineer } = useNestedChain()
        assertCanReadXpert.mockImplementation(async (_projectId: string, id: string) => {
            if (id === engineer.id) throw new ForbiddenException()
        })
        await expect(service.resolve('conversation-1', root.id)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it.each(['tenantId', 'organizationId'] as const)('does not traverse a cross-scope %s', async (key) => {
        const { root, engineer } = useNestedChain()
        engineer[key] = 'outside-scope'
        await expect(service.resolve('conversation-1', root.id)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('does not follow optional edges or connections from a different Agent', async () => {
        const { root, engineer } = useNestedChain()
        engineer.graph.connections[0].required = false
        await expect(service.resolve('conversation-1', root.id)).rejects.toBeInstanceOf(ForbiddenException)
        engineer.graph.connections[0].required = true
        engineer.graph.connections[0].from = 'Other_Agent'
        await expect(service.resolve('conversation-1', root.id)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('terminates cyclic graphs without granting access to an unrelated conversation', async () => {
        const { root, engineer } = useNestedChain()
        engineer.graph.nodes.find((node) => node.type === 'xpert')!.key = root.id
        engineer.graph.connections[0].to = root.id
        await expect(service.resolve('conversation-1', root.id)).rejects.toBeInstanceOf(ForbiddenException)
        expect(resolveCurrentById).toHaveBeenCalledTimes(3)
    })

    it('checks conversation access before resolving any Assistant graph', async () => {
        assertAccess.mockRejectedValue(new ForbiddenException())
        await expect(
            service.resolve('conversation-1', requester.id, { threadId: 'side', messageId: 'visible' })
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(resolveCurrentById).not.toHaveBeenCalled()
        expect(requireThread).not.toHaveBeenCalled()
        expect(visible).not.toHaveBeenCalled()
    })

    it('keeps a conversation in the requester Assistant family non-external', async () => {
        assertAccess.mockResolvedValue({
            id: 'conversation-1',
            threadId: 'thread-1',
            xpertId: 'orchestrator-old',
            projectId: 'project-1',
            tenantId: 'tenant-1',
            organizationId: 'organization-1'
        })

        await expect(service.resolve('conversation-1', requester.id)).resolves.toEqual({
            conversationId: 'conversation-1',
            threadId: 'thread-1',
            xpertId: requester.id,
            projectId: 'project-1',
            isExternalAssistant: false
        })
    })
})

function createXpert(
    id: string,
    slug: string,
    options: { agentKey?: string; externalXpertIds?: string[] } = {}
): IXpert {
    const agentKey = options.agentKey ?? 'Agent_Primary'
    const externalXpertIds = options.externalXpertIds ?? []
    return {
        id,
        tenantId: 'tenant-1',
        organizationId: 'organization-1',
        workspaceId: 'workspace-1',
        type: 'agent',
        slug,
        name: slug,
        graph: {
            nodes: [
                { key: agentKey, type: 'agent' },
                ...externalXpertIds.map((xpertId) => ({ key: xpertId, type: 'xpert' as const }))
            ],
            connections: externalXpertIds.map((xpertId) => ({
                key: `${agentKey}:${xpertId}`,
                from: agentKey,
                to: xpertId,
                type: 'xpert' as const,
                required: true
            }))
        }
    } as IXpert
}
