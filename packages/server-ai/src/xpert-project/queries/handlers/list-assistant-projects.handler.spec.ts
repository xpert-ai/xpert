import { ListAssistantProjectsHandler } from './list-assistant-projects.handler'
import { ListAssistantProjectsQuery } from '../list-assistant-projects.query'
import type { ProjectAccessActor } from '@xpert-ai/plugin-sdk'

describe('ListAssistantProjectsHandler', () => {
    it('returns only active projects readable by the actor and bound to the Assistant', async () => {
        const access = { listReadable: jest.fn() }
        access.listReadable.mockResolvedValue([
            { projectId: 'active', name: 'Active', role: 'owner', archived: false },
            { projectId: 'archived', name: 'Archived', role: 'manager', archived: true },
            { projectId: 'assistant-role', name: 'Assistant access', role: 'assistant', archived: false },
            { projectId: 'unnamed', name: '', role: 'editor', archived: false }
        ])
        const handler = new ListAssistantProjectsHandler(access)
        const actor = {
            tenantId: 'tenant',
            organizationId: 'organization',
            userId: 'user'
        } satisfies ProjectAccessActor

        await expect(handler.execute(new ListAssistantProjectsQuery(actor, 'assistant'))).resolves.toEqual([
            { id: 'active', name: 'Active', role: 'owner' },
            { id: 'unnamed', name: 'unnamed', role: 'editor' }
        ])
        expect(access.listReadable).toHaveBeenCalledWith({
            actor,
            filter: { assistantId: 'assistant' },
            projectIds: undefined
        })
    })

    it('limits a sample lookup to the requested project and rejects actors without an organization', async () => {
        const access = { listReadable: jest.fn().mockResolvedValue([]) }
        const handler = new ListAssistantProjectsHandler(access)
        const actor = {
            tenantId: 'tenant',
            organizationId: 'organization',
            userId: 'user'
        } satisfies ProjectAccessActor
        await handler.execute(new ListAssistantProjectsQuery(actor, 'assistant', 'project'))
        expect(access.listReadable).toHaveBeenCalledWith({
            actor,
            filter: { assistantId: 'assistant' },
            projectIds: ['project']
        })
        access.listReadable.mockClear()
        await expect(
            handler.execute(new ListAssistantProjectsQuery({ ...actor, organizationId: undefined }, 'assistant'))
        ).resolves.toEqual([])
        expect(access.listReadable).not.toHaveBeenCalled()
    })
})
