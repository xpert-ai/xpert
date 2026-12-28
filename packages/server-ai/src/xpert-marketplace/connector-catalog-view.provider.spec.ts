import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ConnectorCatalogViewProvider } from './connector-catalog-view.provider'

describe('ConnectorCatalogViewProvider', () => {
    const workspaceId = '00000000-0000-0000-0000-000000000001'
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        hostId: 'org',
        hostType: 'organization',
        userId: 'user',
        slots: []
    }
    const connectors = {
        definitionsForScope: jest.fn(),
        listBindings: jest.fn()
    }
    const workspaces = {
        getAccess: jest.fn(),
        assertCanManage: jest.fn()
    }
    let provider: ConnectorCatalogViewProvider

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        provider = new ConnectorCatalogViewProvider(connectors as never, workspaces as never)
        workspaces.getAccess.mockResolvedValue({ workspace: { id: workspaceId, organizationId: 'org' } })
        workspaces.assertCanManage.mockResolvedValue(undefined)
        connectors.definitionsForScope.mockResolvedValue([
            {
                provider: 'github',
                label: { en_US: 'GitHub', zh_Hans: 'GitHub' },
                description: { en_US: 'Repositories', zh_Hans: '代码仓库' },
                icon: { type: 'emoji', value: '🐙' }
            },
            { provider: 'mail', label: 'Mail', description: 'Messages', unavailable: 'missing' }
        ])
        connectors.listBindings.mockResolvedValue([{ provider: 'github', status: 'active', profile: { name: 'team' } }])
    })

    afterEach(() => jest.restoreAllMocks())

    it('publishes a connector directory manifest in its organization slot', () => {
        const [manifest] = provider.getViewManifests(context, 'organization.explore-connectors')
        expect(manifest).toMatchObject({
            key: 'directory',
            view: { type: 'remote_component', component: { entry: 'connector-catalog' } },
            clientCommands: [{ key: 'configure' }, { key: 'custom' }]
        })
        expect(RequestContext.hasPermission).toHaveBeenCalledWith(AIPermissionsEnum.XPERT_EDIT)
    })

    it('returns sanitized connector status data for the selected workspace', async () => {
        await expect(
            provider.getViewData(context, 'directory', {
                search: 'github',
                parameters: { workspaceId }
            })
        ).resolves.toEqual({
            items: [
                expect.objectContaining({
                    provider: 'github',
                    status: 'active',
                    profile: 'team',
                    canConfigure: true
                })
            ],
            total: 1,
            canManage: true
        })
        expect(connectors.definitionsForScope).toHaveBeenCalledWith({ type: 'workspace', workspaceId })
        expect(connectors.listBindings).toHaveBeenCalledWith({ type: 'workspace', workspaceId })
    })

    it('rejects workspaces from another organization', async () => {
        workspaces.getAccess.mockResolvedValue({ workspace: { id: workspaceId, organizationId: 'other' } })
        await expect(provider.getViewData(context, 'directory', { parameters: { workspaceId } })).rejects.toThrow(
            ForbiddenException
        )
    })
})
