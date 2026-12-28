import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import {
    AIPermissionsEnum,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest,
    type XpertViewQuery,
    TXpertMarketplaceQuery
} from '@xpert-ai/contracts'
import { RequestContext, ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { avatarForChat } from '../shared/avatar'
import { builtinRemoteEntry } from '../view-extension/builtin-remote-entry'
import { XpertMarketplaceService } from './xpert-marketplace.service'

export const EXPERT_CATALOG_SLOT = 'organization.explore-catalog'
export const EXPERT_CATALOG_PROVIDER = 'platform.expert-catalog'

const querySchema = z
    .object({
        search: z.string().trim().max(200).optional(),
        businessAreaIds: z.array(z.string().uuid()).max(100).optional(),
        businessCategories: z.array(z.string().min(1).max(80)).max(20).optional(),
        technicalCategories: z.array(z.string().min(1).max(80)).max(20).optional(),
        sort: z.enum(['match', 'updated']).default('match'),
        skip: z.number().int().min(0).max(100000).default(0),
        take: z.number().int().min(1).max(100).default(60)
    })
    .strict()

const requestAccessSchema = z
    .object({
        id: z.string().uuid(),
        reason: z.string().trim().min(1).max(500)
    })
    .strict()

@ViewExtensionProvider(EXPERT_CATALOG_PROVIDER)
export class XpertMarketplaceViewProvider implements IXpertViewExtensionProvider {
    constructor(private readonly marketplace: XpertMarketplaceService) {}

    supports(context: XpertResolvedViewHostContext) {
        return (
            context.hostType === 'organization' &&
            !!context.organizationId &&
            context.hostId === context.organizationId &&
            context.organizationId === RequestContext.getOrganizationId() &&
            context.userId === RequestContext.currentUserId() &&
            context.tenantId === RequestContext.currentTenantId() &&
            !RequestContext.currentApiPrincipal() &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT)
        )
    }

    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (!this.supports(context) || slot !== EXPERT_CATALOG_SLOT) return []
        return [
            {
                key: 'directory',
                title: { en_US: 'Experts', zh_Hans: '数字专家' },
                hostType: 'organization',
                slot: EXPERT_CATALOG_SLOT,
                source: { provider: EXPERT_CATALOG_PROVIDER },
                refreshable: true,
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'expert-catalog' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: {
                        supportsSearch: true,
                        supportsParameters: true,
                        supportsPagination: true,
                        defaultPageSize: 60
                    }
                },
                clientCommands: [{ key: 'open' }, { key: 'review' }],
                actions: [
                    {
                        key: 'request-access',
                        label: { en_US: 'Request access', zh_Hans: '申请访问' },
                        actionType: 'invoke'
                    }
                ]
            }
        ]
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'expert-catalog', 'Expert catalog')
    }

    async getViewData(context: XpertResolvedViewHostContext, _viewKey: string, query: XpertViewQuery) {
        this.ensureSupported(context)
        const parsed = querySchema.safeParse({
            ...(query.search === undefined ? {} : { search: query.search }),
            ...(query.parameters ?? {})
        })
        if (!parsed.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))

        const input = parsed.data
        const useCards =
            !input.search &&
            !input.businessAreaIds?.length &&
            !input.businessCategories?.length &&
            !input.technicalCategories?.length
        const result = useCards
            ? await this.marketplace.findCards({
                  ...input,
                  skip: input.skip,
                  take: input.take,
                  sort: input.sort
              } as unknown as Parameters<XpertMarketplaceService['findCards']>[0])
            : await this.marketplace.findMarketplace(input as TXpertMarketplaceQuery)

        // Card avatars may be embedded data URLs. Resolve them on the trusted server so an isolated
        // iframe never has to request a relative API URL or receive the full-size original.
        const items = await Promise.all(
            result.items.map(async (item) => {
                const normalizedAvatar = avatarForChat(item.xpert.avatar)
                const source = normalizedAvatar?.url
                const hasEmbeddedAvatar = typeof source === 'string' && /^data:image\//i.test(source)
                if (!item.hasCardAvatar && !hasEmbeddedAvatar) {
                    return normalizedAvatar === item.xpert.avatar
                        ? item
                        : { ...item, xpert: { ...item.xpert, avatar: normalizedAvatar } }
                }
                const avatar = await this.marketplace.cardAvatar(item.xpert.id).catch(() => ({ url: null }))
                return avatar.url
                    ? {
                          ...item,
                          xpert: {
                              ...item.xpert,
                              avatar: { ...normalizedAvatar, url: avatar.url }
                          }
                      }
                    : normalizedAvatar === item.xpert.avatar
                      ? item
                      : { ...item, xpert: { ...item.xpert, avatar: normalizedAvatar } }
            })
        )
        return {
            items,
            total: result.total ?? items.length,
            businessAreas: result.businessAreas ?? [],
            reviewableCount: result.reviewableCount ?? 0
        }
    }

    async executeViewAction(
        context: XpertResolvedViewHostContext,
        _viewKey: string,
        actionKey: string,
        request: XpertViewActionRequest
    ) {
        this.ensureSupported(context)
        if (actionKey !== 'request-access') throw new NotFoundException()
        const input = requestAccessSchema.safeParse(request.input)
        if (!input.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
        return {
            success: true,
            data: await this.marketplace.requestAccess(input.data.id, { reason: input.data.reason }),
            refresh: true
        }
    }

    private ensureSupported(context: XpertResolvedViewHostContext) {
        if (!this.supports(context)) throw new ForbiddenException()
    }
}
