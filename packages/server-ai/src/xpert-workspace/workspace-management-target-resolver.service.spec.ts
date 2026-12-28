import { ForbiddenException } from '@nestjs/common'

jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentTenantId: jest.fn(() => 'tenant-1'),
        currentUserId: jest.fn(() => 'user-1'),
        getOrganizationId: jest.fn(() => 'org-1')
    }
}))
jest.mock('./workspace.entity', () => ({ XpertWorkspace: class XpertWorkspace {} }))
jest.mock('../xpert-project/entities/project.entity', () => ({ XpertProject: class XpertProject {} }))
jest.mock('./workspace-access.service', () => ({ XpertWorkspaceAccessService: class XpertWorkspaceAccessService {} }))
jest.mock('../xpert-project/services/project-xpert-binding.service', () => ({
    XpertProjectXpertBindingService: class XpertProjectXpertBindingService {}
}))

import { WorkspaceManagementTargetResolver } from './workspace-management-target-resolver.service'

describe('WorkspaceManagementTargetResolver', () => {
    const workspaceRepository = { find: jest.fn(), findOne: jest.fn() }
    const projectRepository = { find: jest.fn(), findOne: jest.fn() }
    const workspaceAccess = { assertCanManage: jest.fn() }
    const xpertBinding = { resolveCurrentById: jest.fn(), contains: jest.fn() }
    let resolver: WorkspaceManagementTargetResolver

    beforeEach(() => {
        jest.clearAllMocks()
        resolver = new WorkspaceManagementTargetResolver(
            workspaceRepository as never,
            projectRepository as never,
            workspaceAccess as never,
            xpertBinding as never
        )
        workspaceAccess.assertCanManage.mockResolvedValue({ capabilities: { canManage: true } })
        xpertBinding.resolveCurrentById.mockResolvedValue({
            id: 'assistant-1',
            tenantId: 'tenant-1',
            slug: 'assistant'
        })
        xpertBinding.contains.mockReturnValue(false)
    })

    it('requires an explicit Project target', async () => {
        await expect(resolver.resolve()).resolves.toMatchObject({ status: 'rejected', code: 'project_required' })
        expect(workspaceRepository.findOne).not.toHaveBeenCalled()
    })

    it('resolves a mapped workspace only after scope and canManage checks', async () => {
        workspaceRepository.findOne.mockResolvedValue({
            id: 'workspace-1',
            name: 'Workspace',
            status: 'active',
            projectId: 'project-1'
        })
        projectRepository.findOne.mockResolvedValue({
            id: 'project-1',
            name: 'Project',
            status: 'active',
            applicationKey: 'platform',
            projectTypeKey: 'workspace-management'
        })

        await expect(resolver.resolve('project-1')).resolves.toEqual({
            status: 'ok',
            target: {
                projectId: 'project-1',
                projectName: 'Project',
                projectStatus: 'active',
                workspaceId: 'workspace-1',
                workspaceName: 'Workspace',
                workspaceStatus: 'active',
                canManage: true,
                binding: 'bound'
            }
        })
        expect(workspaceAccess.assertCanManage).toHaveBeenCalledWith('workspace-1', { relations: ['members'] })
    })

    it('returns a structured denial when workspace management is unavailable', async () => {
        workspaceRepository.findOne.mockResolvedValue({
            id: 'workspace-1',
            name: 'Workspace',
            status: 'active',
            projectId: 'project-1'
        })
        projectRepository.findOne.mockResolvedValue({ id: 'project-1', name: 'Project', status: 'active' })
        workspaceAccess.assertCanManage.mockRejectedValue(new ForbiddenException())

        await expect(resolver.resolve('project-1')).resolves.toMatchObject({
            status: 'not_found',
            code: 'workspace_target_not_found',
            projectId: 'project-1'
        })
    })

    it('lists only mapped targets with canManage access', async () => {
        workspaceRepository.find.mockResolvedValue([
            { id: 'workspace-1', name: 'Workspace A', status: 'active', projectId: 'project-1' },
            { id: 'workspace-2', name: 'Workspace B', status: 'active', projectId: 'project-2' }
        ])
        projectRepository.find.mockResolvedValue([
            {
                id: 'project-1',
                name: 'Project A',
                status: 'active',
                applicationKey: 'platform',
                projectTypeKey: 'workspace-management'
            },
            {
                id: 'project-2',
                name: 'Project B',
                status: 'active',
                applicationKey: 'platform',
                projectTypeKey: 'workspace-management'
            }
        ])
        workspaceAccess.assertCanManage.mockImplementation(async (id: string) => ({
            capabilities: { canManage: id === 'workspace-1' }
        }))

        await expect(resolver.listTargets()).resolves.toEqual([
            {
                projectId: 'project-1',
                projectName: 'Project A',
                projectStatus: 'active',
                workspaceId: 'workspace-1',
                workspaceName: 'Workspace A',
                workspaceStatus: 'active',
                canManage: true,
                binding: 'bound'
            }
        ])
    })
    it('rejects a mapped Project with a different type', async () => {
        workspaceRepository.findOne.mockResolvedValue({
            id: 'workspace-1',
            name: 'Workspace',
            status: 'active',
            projectId: 'project-1'
        })
        projectRepository.findOne.mockResolvedValue({
            id: 'project-1',
            name: 'Project',
            status: 'active',
            applicationKey: 'platform',
            projectTypeKey: 'general'
        })
        await expect(resolver.resolve('project-1')).resolves.toMatchObject({
            status: 'not_found',
            code: 'workspace_target_not_found'
        })
    })

    it('creates an idempotent management Project and binds it to the Workspace', async () => {
        const managerWorkspace = { id: 'workspace-1', name: 'Workspace', status: 'active', projectId: null }
        const managerProject = {
            create: jest.fn((value) => ({ id: 'project-1', ...value })),
            save: jest.fn(async (value) => ({ id: value.id ?? 'project-1', ...value }))
        }
        const managerWorkspaceRepo = {
            findOne: jest.fn().mockResolvedValue(managerWorkspace),
            save: jest.fn(async (value) => value)
        }
        const manager = {
            getRepository: jest.fn((entity) =>
                entity.name === 'XpertWorkspace' ? managerWorkspaceRepo : managerProject
            )
        }
        ;(workspaceRepository as { manager?: unknown }).manager = {
            transaction: jest.fn(async (callback) => callback(manager))
        }
        workspaceAccess.assertCanManage.mockResolvedValue({ capabilities: { canManage: true } })
        await expect(resolver.ensureManagementProject('workspace-1', 'assistant-1')).resolves.toMatchObject({
            status: 'ok',
            target: { projectId: 'project-1', binding: 'bound' }
        })
        expect(managerWorkspaceRepo.save).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1' }))
        expect(managerProject.save).toHaveBeenCalledWith(
            expect.objectContaining({ xperts: [expect.objectContaining({ id: 'assistant-1' })] })
        )
    })

    it('repairs the Assistant binding on an existing management Project', async () => {
        const managerWorkspace = { id: 'workspace-1', name: 'Workspace', status: 'active', projectId: 'project-1' }
        const managerProject = {
            findOne: jest.fn().mockResolvedValue({
                id: 'project-1',
                name: 'Workspace management',
                status: 'active',
                applicationKey: 'platform',
                projectTypeKey: 'workspace-management',
                xperts: []
            }),
            save: jest.fn(async (value) => value)
        }
        const managerWorkspaceRepo = { findOne: jest.fn().mockResolvedValue(managerWorkspace), save: jest.fn() }
        const manager = {
            getRepository: jest.fn((entity) =>
                entity.name === 'XpertWorkspace' ? managerWorkspaceRepo : managerProject
            )
        }
        ;(workspaceRepository as { manager?: unknown }).manager = {
            transaction: jest.fn(async (callback) => callback(manager))
        }

        await expect(resolver.ensureManagementProject('workspace-1', 'assistant-1')).resolves.toMatchObject({
            status: 'ok',
            target: { projectId: 'project-1', binding: 'bound' }
        })
        expect(managerProject.save).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'project-1',
                xperts: [expect.objectContaining({ id: 'assistant-1' })]
            })
        )
        expect(managerWorkspaceRepo.save).not.toHaveBeenCalled()
    })
})
