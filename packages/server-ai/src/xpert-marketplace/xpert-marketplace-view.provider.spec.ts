import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { XpertMarketplaceViewProvider } from './xpert-marketplace-view.provider'

describe('XpertMarketplaceViewProvider', () => {
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        hostId: 'org',
        hostType: 'organization',
        userId: 'user',
        slots: []
    }
    const marketplace = {
        findCards: jest.fn(),
        findMarketplace: jest.fn(),
        cardAvatar: jest.fn(),
        requestAccess: jest.fn()
    }
    let provider: XpertMarketplaceViewProvider

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        provider = new XpertMarketplaceViewProvider(marketplace as never)
    })

    afterEach(() => jest.restoreAllMocks())

    it('publishes an organization expert directory manifest only in its slot', () => {
        const [manifest] = provider.getViewManifests(context, 'organization.explore-catalog')
        expect(manifest).toMatchObject({
            key: 'directory',
            hostType: 'organization',
            view: { type: 'remote_component', component: { entry: 'expert-catalog' } },
            clientCommands: [{ key: 'open' }, { key: 'review' }]
        })
        expect(provider.getViewManifests(context, 'organization.applications')).toEqual([])
        expect(RequestContext.hasPermission).toHaveBeenCalledWith(AIPermissionsEnum.XPERT_EDIT)
    })

    it('uses the card query for an unfiltered first page', async () => {
        marketplace.findCards.mockResolvedValue({ items: [], total: 4, businessAreas: [], reviewableCount: 1 })
        await expect(
            provider.getViewData(context, 'directory', { search: '', parameters: { sort: 'match', skip: 0, take: 60 } })
        ).resolves.toEqual({ items: [], total: 4, businessAreas: [], reviewableCount: 1 })
        expect(marketplace.findCards).toHaveBeenCalledWith({ search: '', sort: 'match', skip: 0, take: 60 })
        expect(marketplace.findMarketplace).not.toHaveBeenCalled()
    })

    it('normalizes stored Emoji Mart avatar ids before crossing the iframe boundary', async () => {
        marketplace.findCards.mockResolvedValue({
            items: [
                {
                    xpert: { id: 'expert-1', avatar: { emoji: { id: 'factory' } } },
                    hasCardAvatar: false
                }
            ],
            total: 1,
            businessAreas: [],
            reviewableCount: 0
        })

        const result = await provider.getViewData(context, 'directory', {})

        expect(result.items[0].xpert.avatar.emoji).toEqual({ id: 'factory', unified: '1f3ed' })
    })

    it('uses the full marketplace query when a filter or search is present', async () => {
        marketplace.findMarketplace.mockResolvedValue({ items: [{ xpert: { id: 'x', avatar: {} } }], total: 1 })
        const businessAreaId = '00000000-0000-0000-0000-000000000001'
        await provider.getViewData(context, 'directory', {
            search: 'finance',
            parameters: {
                businessAreaIds: [businessAreaId],
                businessCategories: ['finance'],
                technicalCategories: ['workflow'],
                sort: 'updated',
                skip: 0,
                take: 60
            }
        })
        expect(marketplace.findMarketplace).toHaveBeenCalledWith({
            search: 'finance',
            businessAreaIds: [businessAreaId],
            businessCategories: ['finance'],
            technicalCategories: ['workflow'],
            sort: 'updated',
            skip: 0,
            take: 60
        })
        expect(marketplace.findCards).not.toHaveBeenCalled()
    })

    it('validates and delegates access requests', async () => {
        const id = '00000000-0000-0000-0000-000000000001'
        marketplace.requestAccess.mockResolvedValue({ id: 'request' })
        await expect(
            provider.executeViewAction(context, 'directory', 'request-access', { input: { id, reason: 'Need it' } })
        ).resolves.toEqual({ success: true, data: { id: 'request' }, refresh: true })
        expect(marketplace.requestAccess).toHaveBeenCalledWith(id, { reason: 'Need it' })
    })

    it('rejects unsupported organization contexts', async () => {
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue('other')
        expect(provider.getViewManifests(context, 'organization.explore-catalog')).toEqual([])
        await expect(provider.getViewData(context, 'directory', {})).rejects.toThrow(ForbiddenException)
    })
})
