import { ConflictException, ForbiddenException } from '@nestjs/common'
import { WorkflowNodeTypeEnum, type TXpertGraph, type TXpertTeamDraft } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Xpert } from './xpert.entity'
import { draftRevision } from './shared/draft-revision'
import { WorkspaceXpertsManagementService } from './workspace-xperts-management.service'

jest.mock('./xpert.service', () => ({ XpertService: class XpertService {} }))
jest.mock('../xpert-workspace/workspace-management-target-resolver.service', () => ({
    WorkspaceManagementTargetResolver: class WorkspaceManagementTargetResolver {}
}))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: { currentUser: jest.fn(() => ({ id: 'user-1', tenantId: 'tenant-1' })) }
}))

const published: TXpertGraph = {
    nodes: [
        {
            type: 'agent',
            key: 'Agent_Assistant',
            position: { x: 0, y: 0 },
            entity: { key: 'Agent_Assistant', title: 'Published', prompt: 'published secret' }
        }
    ],
    connections: []
}

function row(): Xpert {
    const draft: TXpertTeamDraft = {
        team: { id: 'assistant-1', workspaceId: 'workspace-1', agent: { key: 'Agent_Assistant' } },
        nodes: [
            {
                type: 'agent',
                key: 'Agent_Assistant',
                position: { x: 0, y: 0 },
                entity: { key: 'Agent_Assistant', title: 'Draft', prompt: 'draft secret' }
            },
            {
                type: 'workflow',
                key: 'Workflow_1',
                position: { x: 120, y: 0 },
                entity: { id: 'Workflow_1', key: 'Workflow_1', type: WorkflowNodeTypeEnum.MIDDLEWARE, title: 'Review' }
            }
        ],
        connections: [{ key: 'Agent_Assistant/Workflow_1', type: 'edge', from: 'Agent_Assistant', to: 'Workflow_1' }]
    }
    return {
        id: 'assistant-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        workspaceId: 'workspace-1',
        name: 'assistant-name',
        slug: 'assistant-slug',
        title: 'Workspace Assistant',
        description: 'Assistant description',
        type: 'agent',
        active: true,
        latest: true,
        version: '1',
        publishAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
        graph: published,
        draft
    } as Xpert
}

describe('WorkspaceXpertsManagementService', () => {
    const assistants = {
        getAllByWorkspace: jest.fn(),
        assertCanAuthorById: jest.fn(),
        findOneByIdWithinTenant: jest.fn(),
        saveSettingsDraft: jest.fn()
    }
    const targetResolver = {
        resolve: jest.fn().mockResolvedValue({
            status: 'ok',
            target: {
                projectId: 'project-1',
                projectName: 'Project',
                workspaceId: 'workspace-1',
                workspaceName: 'Workspace',
                canManage: true
            }
        })
    }
    const service = new WorkspaceXpertsManagementService(assistants as never, targetResolver as never)

    beforeEach(() => {
        jest.clearAllMocks()
        assistants.assertCanAuthorById.mockResolvedValue(undefined)
        assistants.saveSettingsDraft.mockReset()
        jest.mocked(RequestContext.currentUser).mockReturnValue({ id: 'user-1', tenantId: 'tenant-1' } as never)
        targetResolver.resolve.mockResolvedValue({
            status: 'ok',
            target: {
                projectId: 'project-1',
                projectName: 'Project',
                workspaceId: 'workspace-1',
                workspaceName: 'Workspace',
                canManage: true
            }
        })
    })

    it('catalogs only bounded authorable assistant summaries', async () => {
        const assistant = row()
        assistants.getAllByWorkspace.mockResolvedValue({ items: [assistant], total: 1 })

        const result = await service.catalog('project-1', { page: 1, pageSize: 10 })

        expect(result).toMatchObject({ status: 'ok', total: 1, page: 1, pageSize: 10 })
        const item = (result.items as Array<Record<string, unknown>>)[0]
        expect(item).toMatchObject({ id: assistant.id, title: assistant.title, hasDraft: true })
        expect(JSON.stringify(result)).not.toContain('draft secret')
        expect(assistants.getAllByWorkspace).toHaveBeenCalledWith(
            'workspace-1',
            expect.objectContaining({
                where: expect.objectContaining({ latest: true, type: 'agent' }),
                withDeleted: false
            }),
            false,
            expect.objectContaining({ id: 'user-1' })
        )
        expect(targetResolver.resolve).toHaveBeenCalledWith('project-1')
    })

    it('inspects a selected assistant with author ACL and revision checks', async () => {
        const assistant = row()
        assistants.findOneByIdWithinTenant.mockResolvedValue(assistant)
        const revision = draftRevision(assistant)

        const result = await service.inspect('project-1', { assistantId: assistant.id, expectedRevision: revision })

        expect(result).toMatchObject({ status: 'ok', revision, publishedRevision: expect.any(String) })
        expect(result.draft).toMatchObject({ graph: { nodeCount: 2, connectionCount: 1 } })
        expect(JSON.stringify(result)).not.toContain('published secret')
        expect(JSON.stringify(result)).not.toContain('draft secret')
        expect(assistants.assertCanAuthorById).toHaveBeenCalledWith(assistant.id, 'workspace-1')
    })

    it('returns bounded draft versus published graph changes without exposing prompt content', async () => {
        const assistant = row()
        Reflect.set(assistant.draft!.nodes[0].entity, 'prompt', 'drafted secret!!')
        assistants.findOneByIdWithinTenant.mockResolvedValue(assistant)

        const result = await service.diff('project-1', { assistantId: assistant.id, maxChanges: 10 })
        const json = JSON.stringify(result)

        expect(result).toMatchObject({ status: 'ok', hasDraft: true })
        expect(result.nodes).toMatchObject({ added: [expect.objectContaining({ key: 'Workflow_1' })] })
        expect((result.nodes as { changed: unknown[] }).changed).toHaveLength(1)
        expect(json).not.toContain('published secret')
        expect(json).not.toContain('draft secret')
    })

    it('returns a structured conflict and preserves authorisation failures', async () => {
        const assistant = row()
        assistants.findOneByIdWithinTenant.mockResolvedValue(assistant)
        const conflict = await service.diff('project-1', { assistantId: assistant.id, expectedRevision: 'stale' })
        expect(conflict).toMatchObject({ status: 'conflict', code: 'revision_conflict', expectedRevision: 'stale' })

        assistants.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
        await expect(service.inspect('project-1', { assistantId: assistant.id })).rejects.toBeInstanceOf(
            ForbiddenException
        )
    })

    it('updates only the primary prompt through the revisioned draft save path', async () => {
        const assistant = row()
        assistants.findOneByIdWithinTenant.mockResolvedValue(assistant)
        assistants.saveSettingsDraft.mockResolvedValue('next-revision')
        const revision = draftRevision(assistant)

        const result = await service.updatePrompt('project-1', {
            assistantId: assistant.id,
            prompt: 'new prompt text',
            expectedRevision: revision,
            confirmed: true
        })

        expect(result).toMatchObject({
            status: 'ok',
            outcome: 'applied',
            applied: true,
            assistantId: assistant.id,
            changedFields: ['prompt'],
            revision: 'next-revision'
        })
        expect(JSON.stringify(result)).not.toContain('new prompt text')
        expect(assistants.saveSettingsDraft).toHaveBeenCalledWith(
            assistant,
            expect.objectContaining({
                nodes: expect.arrayContaining([
                    expect.objectContaining({ entity: expect.objectContaining({ prompt: 'new prompt text' }) })
                ])
            }),
            revision
        )
    })

    it('preserves capability-owned prompt instructions while updating the user prompt', async () => {
        const assistant = row()
        Reflect.set(assistant.draft!.nodes[0].entity, 'prompt', 'old prompt\n\nmanaged instructions')
        assistant.draft!.team.options = {
            assistantCapabilities: {
                version: 1,
                selected: ['workspace-agentic-management'],
                agentKey: 'Agent_Assistant',
                instructions: '\n\nmanaged instructions',
                nodes: [],
                connections: []
            }
        } as never
        assistants.findOneByIdWithinTenant.mockResolvedValue(assistant)
        assistants.saveSettingsDraft.mockResolvedValue('next-revision')
        const revision = draftRevision(assistant)

        await service.updatePrompt('project-1', {
            assistantId: assistant.id,
            prompt: 'new prompt',
            expectedRevision: revision,
            confirmed: true
        })

        const draft = assistants.saveSettingsDraft.mock.calls[0][1] as TXpertTeamDraft
        expect(Reflect.get(draft.nodes[0].entity, 'prompt')).toBe('new prompt\n\nmanaged instructions')
        expect(draft.team.options?.assistantCapabilities?.instructions).toBe('\n\nmanaged instructions')
    })

    it('returns conflict or unknown outcome without replaying a prompt write', async () => {
        const assistant = row()
        assistants.findOneByIdWithinTenant.mockResolvedValue(assistant)
        const revision = draftRevision(assistant)
        assistants.saveSettingsDraft.mockRejectedValueOnce(new ConflictException())
        await expect(
            service.updatePrompt('project-1', {
                assistantId: assistant.id,
                prompt: 'conflicting prompt',
                expectedRevision: revision,
                confirmed: true
            })
        ).resolves.toMatchObject({ status: 'conflict', outcome: 'not_applied' })

        assistants.saveSettingsDraft.mockRejectedValueOnce(new Error('connection dropped'))
        await expect(
            service.updatePrompt('project-1', {
                assistantId: assistant.id,
                prompt: 'unknown prompt',
                expectedRevision: revision,
                confirmed: true
            })
        ).resolves.toMatchObject({ status: 'unavailable', outcome: 'unknown', verificationRequired: true })
    })
})
