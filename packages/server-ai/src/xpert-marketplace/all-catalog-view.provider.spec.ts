import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, LanguagesEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AllCatalogViewProvider } from './all-catalog-view.provider'

describe('AllCatalogViewProvider', () => {
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        hostId: 'org',
        hostType: 'organization',
        userId: 'user',
        slots: []
    }
    const marketplace = { findCards: jest.fn() }
    const applications = { getCatalog: jest.fn() }
    const templates = { getCatalog: jest.fn(), getCatalogAvatar: jest.fn() }
    const skills = { findMarketplace: jest.fn() }
    const connectors = { definitionsForScope: jest.fn(), listBindings: jest.fn() }
    const workspaces = { getAccess: jest.fn() }
    let provider: AllCatalogViewProvider

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.English)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        provider = new AllCatalogViewProvider(
            marketplace as never,
            applications as never,
            templates as never,
            skills as never,
            connectors as never,
            workspaces as never
        )
        marketplace.findCards.mockResolvedValue({ items: [], total: 0 })
        applications.getCatalog.mockResolvedValue([])
        templates.getCatalog.mockResolvedValue({ items: [], total: 0 })
        skills.findMarketplace.mockResolvedValue({ items: [], total: 0 })
        connectors.definitionsForScope.mockResolvedValue([])
        connectors.listBindings.mockResolvedValue([])
    })

    afterEach(() => jest.restoreAllMocks())

    it('publishes the aggregate remote directory only in its slot', () => {
        const [manifest] = provider.getViewManifests(context, 'organization.explore-all')
        expect(manifest).toMatchObject({
            key: 'directory',
            view: { type: 'remote_component', component: { entry: 'all-catalog' } },
            clientCommands: [{ key: 'open' }, { key: 'request-access' }]
        })
        expect(provider.getViewManifests(context, 'organization.explore-catalog')).toEqual([])
        expect(RequestContext.hasPermission).toHaveBeenCalledWith(AIPermissionsEnum.XPERT_VIEW)
    })

    it('interleaves resources from each catalog and applies pagination', async () => {
        marketplace.findCards.mockResolvedValue({
            items: [
                {
                    xpert: {
                        id: 'expert-1',
                        slug: 'expert-one',
                        name: 'Expert one',
                        description: 'Expert description',
                        avatar: {}
                    },
                    marketplace: { summary: 'Expert summary', capabilityTags: [] },
                    accessStatus: 'accessible'
                }
            ],
            total: 1
        })
        applications.getCatalog.mockResolvedValue([
            {
                application: {
                    id: 'app-1',
                    pluginName: 'plugin',
                    appName: 'app',
                    displayName: 'Application',
                    description: 'Application description',
                    icon: null,
                    config: { presentation: {} }
                },
                marketplace: { tags: [] },
                status: { status: 'ready', assistantSlug: 'app-assistant' }
            }
        ])
        templates.getCatalog.mockResolvedValue({
            items: [
                {
                    id: 'template-1',
                    name: 'Template',
                    title: 'Template',
                    description: 'Template description',
                    category: 'General',
                    avatar: {}
                }
            ],
            total: 1
        })
        skills.findMarketplace.mockResolvedValue({
            items: [
                {
                    id: 'skill-1',
                    skillId: 'skill-one',
                    skillPath: 'skill-one',
                    name: 'Skill',
                    description: 'Skill description',
                    tags: []
                }
            ],
            total: 1
        })
        const result = await provider.getViewData(context, 'directory', {
            parameters: { skip: 1, take: 2 }
        })
        expect(result.total).toBe(4)
        expect(result.items.map((item) => item.kind)).toEqual(['applications', 'templates'])
        expect(result.hasMore).toBe(true)
    })

    it('rejects a workspace from another organization', async () => {
        workspaces.getAccess.mockResolvedValue({ workspace: { id: 'workspace', organizationId: 'other' } })
        await expect(
            provider.getViewData(context, 'directory', {
                parameters: { workspaceId: '00000000-0000-0000-0000-000000000001' }
            })
        ).rejects.toThrow(ForbiddenException)
    })

    it('hydrates template avatars and sends renderable emoji values to the aggregate view', async () => {
        marketplace.findCards.mockResolvedValue({
            items: [
                {
                    xpert: { id: 'expert-1', name: 'Factory expert', avatar: { emoji: { id: 'factory' } } },
                    marketplace: { summary: 'Expert summary', capabilityTags: [] },
                    accessStatus: 'accessible'
                }
            ],
            total: 1
        })
        templates.getCatalog.mockResolvedValue({
            items: [
                {
                    id: 'template-1',
                    name: 'Template',
                    title: 'Template',
                    description: 'Template description',
                    category: 'General',
                    avatar: { url: '/api/xpert-template/catalog-avatar/template-1?v=hash' }
                }
            ],
            total: 1
        })
        templates.getCatalogAvatar.mockResolvedValue({ url: 'data:image/png;base64,avatar' })

        const result = await provider.getViewData(context, 'directory', {})
        const expert = result.items.find((item) => item.kind === 'experts')
        const template = result.items.find((item) => item.kind === 'templates')

        expect(expert?.avatarEmoji).toBe('1f3ed')
        expect(template?.avatarUrl).toBe('data:image/png;base64,avatar')
        expect(templates.getCatalogAvatar).toHaveBeenCalledWith('template-1', LanguagesEnum.English)
    })
})
