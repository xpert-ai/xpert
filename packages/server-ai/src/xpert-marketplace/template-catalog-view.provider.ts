import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import {
    AIPermissionsEnum,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest,
    type XpertViewActionResult,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { RequestContext, ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { avatarForChat } from '../shared/avatar'
import { XpertTemplateService } from '../xpert-template/xpert-template.service'
import { builtinRemoteEntry } from '../view-extension/builtin-remote-entry'

export const TEMPLATE_CATALOG_SLOT = 'organization.explore-templates'
export const TEMPLATE_CATALOG_PROVIDER = 'platform.template-catalog'

const querySchema = z
    .object({
        search: z.string().trim().max(200).optional(),
        category: z.string().trim().min(1).max(100).optional(),
        source: z.string().trim().min(1).max(100).optional(),
        skip: z.number().int().min(0).max(100000).default(0),
        take: z.number().int().min(1).max(100).default(60)
    })
    .strict()

@ViewExtensionProvider(TEMPLATE_CATALOG_PROVIDER)
export class TemplateCatalogViewProvider implements IXpertViewExtensionProvider {
    constructor(private readonly templates: XpertTemplateService) {}

    supports(context: XpertResolvedViewHostContext) {
        return (
            context.hostType === 'organization' &&
            !!context.organizationId &&
            context.hostId === context.organizationId &&
            context.organizationId === RequestContext.getOrganizationId() &&
            context.userId === RequestContext.currentUserId() &&
            context.tenantId === RequestContext.currentTenantId() &&
            !RequestContext.currentApiPrincipal() &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_VIEW)
        )
    }

    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (!this.supports(context) || slot !== TEMPLATE_CATALOG_SLOT) return []
        return [
            {
                key: 'directory',
                title: { en_US: 'Assistant templates', zh_Hans: '智能体模板' },
                hostType: 'organization',
                slot: TEMPLATE_CATALOG_SLOT,
                source: { provider: TEMPLATE_CATALOG_PROVIDER },
                refreshable: true,
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'template-catalog' },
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
                clientCommands: [{ key: 'open' }]
            }
        ]
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'template-catalog', 'Assistant template catalog')
    }

    async getViewData(context: XpertResolvedViewHostContext, _viewKey: string, query: XpertViewQuery) {
        this.ensureSupported(context)
        const parsed = querySchema.safeParse({
            ...(query.search === undefined ? {} : { search: query.search }),
            ...(query.parameters ?? {})
        })
        if (!parsed.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
        const result = await this.templates.getCatalog(RequestContext.getLanguageCode(), {
            search: parsed.data.search,
            category: parsed.data.category,
            pluginName: undefined,
            source: parsed.data.source,
            offset: parsed.data.skip,
            limit: parsed.data.take
        })
        const items = await Promise.all(
            result.items.map(async (item) => {
                const avatarUrl = item.avatar?.url
                const hasCatalogAvatarUrl =
                    typeof avatarUrl === 'string' && avatarUrl.startsWith('/api/xpert-template/catalog-avatar/')
                const avatar = hasCatalogAvatarUrl
                    ? await this.templates.getCatalogAvatar(item.id, RequestContext.getLanguageCode()).catch(() => null)
                    : avatarForChat(item.avatar)

                return {
                    id: item.id,
                    title: item.title || item.name,
                    description: item.description || '',
                    publisher: item.pluginDisplayName || item.pluginName || 'Xpert',
                    category: item.category,
                    source: item.source || 'builtin',
                    avatarUrl: avatar?.url ?? null,
                    avatarEmoji: avatar?.emoji?.unified ?? avatar?.emoji?.id ?? null,
                    avatarBackground: avatar?.background ?? null,
                    tags: item.category ? [item.category] : []
                }
            })
        )
        return {
            items,
            total: result.total,
            offset: result.offset,
            limit: result.limit,
            categories: result.categories,
            sources: result.sources ?? [...new Set(result.items.map((item) => item.source || 'builtin'))]
        }
    }

    async executeViewAction(
        _context: XpertResolvedViewHostContext,
        _viewKey: string,
        _actionKey: string,
        _request: XpertViewActionRequest
    ): Promise<XpertViewActionResult> {
        void _context
        void _viewKey
        void _actionKey
        void _request
        throw new NotFoundException()
    }

    private ensureSupported(context: XpertResolvedViewHostContext) {
        if (!this.supports(context)) throw new ForbiddenException()
    }
}
