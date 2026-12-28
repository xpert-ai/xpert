import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SkillCatalogViewProvider } from './skill-catalog-view.provider'

describe('SkillCatalogViewProvider', () => {
    const workspaceId = '00000000-0000-0000-0000-000000000001'
    const indexId = '00000000-0000-0000-0000-000000000002'
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        hostId: 'org',
        hostType: 'organization',
        userId: 'user',
        slots: []
    }
    const indexes = { findMarketplace: jest.fn() }
    const packages = { getAllByWorkspace: jest.fn(), installSkillPackage: jest.fn() }
    const workspaces = { getAccess: jest.fn(), assertCanWrite: jest.fn() }
    let provider: SkillCatalogViewProvider

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.XPERT_VIEW
        )
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'user' } as never)
        provider = new SkillCatalogViewProvider(indexes as never, packages as never, workspaces as never)
        indexes.findMarketplace.mockResolvedValue({
            items: [
                {
                    id: indexId,
                    skillId: 'weather',
                    skillPath: 'weather',
                    name: 'Weather',
                    description: 'Weather skill',
                    publisher: { displayName: 'Xpert' },
                    tags: ['data']
                }
            ],
            total: 1
        })
        workspaces.getAccess.mockResolvedValue({
            workspace: { id: workspaceId, organizationId: 'org' },
            capabilities: { canWrite: true }
        })
        workspaces.assertCanWrite.mockResolvedValue({
            workspace: { id: workspaceId, organizationId: 'org' },
            capabilities: { canWrite: true }
        })
        packages.getAllByWorkspace.mockResolvedValue({ items: [{ skillIndexId: indexId }], total: 1 })
        packages.installSkillPackage.mockResolvedValue({ id: 'package-1' })
    })

    afterEach(() => jest.restoreAllMocks())

    it('publishes a skill directory manifest with an install action', () => {
        const [manifest] = provider.getViewManifests(context, 'organization.explore-skills')
        expect(manifest).toMatchObject({
            key: 'directory',
            view: { type: 'remote_component', component: { entry: 'skill-catalog' } },
            clientCommands: [{ key: 'installed-count' }],
            actions: [{ key: 'install' }]
        })
    })

    it('returns paged skill indexes and installed state for a writable workspace', async () => {
        await expect(
            provider.getViewData(context, 'directory', {
                search: 'weather',
                parameters: { workspaceId, skip: 0, take: 20 }
            })
        ).resolves.toEqual({
            items: [
                {
                    id: indexId,
                    name: 'Weather',
                    description: 'Weather skill',
                    publisher: 'Xpert',
                    tags: ['data'],
                    installed: true
                }
            ],
            total: 1,
            canInstall: true,
            readOnly: false,
            installedCount: 1
        })
        expect(indexes.findMarketplace).toHaveBeenCalledWith(
            { skip: 0, take: 20, order: { updatedAt: 'DESC' } },
            'weather'
        )
    })

    it('rejects a workspace from another organization', async () => {
        workspaces.getAccess.mockResolvedValue({
            workspace: { id: workspaceId, organizationId: 'other' },
            capabilities: { canWrite: true }
        })
        await expect(provider.getViewData(context, 'directory', { parameters: { workspaceId } })).rejects.toThrow(
            ForbiddenException
        )
    })

    it('installs a skill only after validating workspace ownership', async () => {
        await expect(
            provider.executeViewAction(context, 'directory', 'install', {
                input: { workspaceId, indexId }
            })
        ).resolves.toMatchObject({ success: true, data: { id: 'package-1' }, refresh: true })
        expect(packages.installSkillPackage).toHaveBeenCalledWith(workspaceId, indexId)
    })
})
