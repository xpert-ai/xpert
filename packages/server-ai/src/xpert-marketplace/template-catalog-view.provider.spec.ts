import { AIPermissionsEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { TemplateCatalogViewProvider } from './template-catalog-view.provider'

describe('TemplateCatalogViewProvider', () => {
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        hostId: 'org',
        hostType: 'organization',
        userId: 'user',
        slots: []
    }
    const templates = { getCatalog: jest.fn(), getCatalogAvatar: jest.fn() }
    let provider: TemplateCatalogViewProvider

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue('zh_CN' as never)
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.XPERT_VIEW
        )
        provider = new TemplateCatalogViewProvider(templates as never)
        templates.getCatalog.mockResolvedValue({
            items: [
                {
                    id: 'builtin/weather',
                    name: 'weather',
                    title: '天气助手',
                    description: '查询天气',
                    category: 'productivity',
                    pluginName: undefined,
                    pluginDisplayName: undefined,
                    source: 'builtin',
                    avatar: { url: null, emoji: { unified: '☀️' } }
                }
            ],
            total: 1,
            offset: 0,
            limit: 60,
            categories: ['productivity']
        })
    })

    afterEach(() => jest.restoreAllMocks())

    it('publishes a template directory manifest with an open command', () => {
        const [manifest] = provider.getViewManifests(context, 'organization.explore-templates')
        expect(manifest).toMatchObject({
            key: 'directory',
            view: { type: 'remote_component', component: { entry: 'template-catalog' } },
            clientCommands: [{ key: 'open' }]
        })
    })

    it('returns localized paged templates', async () => {
        await expect(
            provider.getViewData(context, 'directory', {
                search: 'weather',
                parameters: { skip: 0, take: 20 }
            })
        ).resolves.toMatchObject({
            items: [
                expect.objectContaining({
                    id: 'builtin/weather',
                    title: '天气助手',
                    publisher: 'Xpert',
                    category: 'productivity',
                    source: 'builtin'
                })
            ],
            total: 1,
            offset: 0,
            limit: 60,
            categories: ['productivity']
        })
        expect(templates.getCatalog).toHaveBeenCalledWith('zh_CN', {
            search: 'weather',
            category: undefined,
            pluginName: undefined,
            offset: 0,
            limit: 20
        })
    })

    it('resolves inline catalog avatars before returning data to an isolated iframe', async () => {
        templates.getCatalog.mockResolvedValue({
            items: [
                {
                    id: 'agent-plugin/weather',
                    name: 'weather',
                    title: '天气助手',
                    description: '查询天气',
                    category: 'productivity',
                    pluginName: 'weather-plugin',
                    pluginDisplayName: 'Weather Plugin',
                    source: 'agent-plugin',
                    avatar: {
                        url: '/api/xpert-template/catalog-avatar/agent-plugin%2Fweather?v=hash'
                    }
                }
            ],
            total: 1,
            offset: 0,
            limit: 60,
            categories: ['productivity']
        })
        templates.getCatalogAvatar.mockResolvedValue({ url: 'data:image/png;base64,aGVsbG8=' })

        await expect(provider.getViewData(context, 'directory', {})).resolves.toMatchObject({
            items: [
                expect.objectContaining({
                    id: 'agent-plugin/weather',
                    avatarUrl: 'data:image/png;base64,aGVsbG8='
                })
            ]
        })
        expect(templates.getCatalogAvatar).toHaveBeenCalledWith('agent-plugin/weather', 'zh_CN')
    })
})
