import { BadRequestException, ForbiddenException } from '@nestjs/common'
import {
    AIPermissionsEnum,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { RequestContext, ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { ConnectorService } from '../connector/connector.service'
import { PluginApplicationService } from '../plugin-resource/application/plugin-application.service'
import { avatarForChat } from '../shared/avatar'
import { SkillRepositoryIndexService } from '../skill-repository/repository-index/skill-repository-index.service'
import { XpertTemplateService } from '../xpert-template/xpert-template.service'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'
import { builtinRemoteEntry } from '../view-extension/builtin-remote-entry'
import { XpertMarketplaceService } from './xpert-marketplace.service'

export const ALL_CATALOG_SLOT = 'organization.explore-all'
export const ALL_CATALOG_PROVIDER = 'platform.all-catalog'

const querySchema = z
    .object({
        workspaceId: z.string().uuid().optional(),
        search: z.string().trim().max(200).optional(),
        sort: z.enum(['match', 'name']).default('match'),
        skip: z.number().int().min(0).max(100000).default(0),
        take: z.number().int().min(1).max(100).default(12)
    })
    .strict()

type CatalogKind = 'experts' | 'applications' | 'templates' | 'skills' | 'connectors'
type CatalogIcon = { type: string; value: string; color?: string }

export type AllCatalogItem = {
    id: string
    kind: CatalogKind
    title: string
    subtitle?: string
    description: string
    publisher?: string
    action: 'open' | 'request' | 'create' | 'details'
    disabled?: boolean
    tags?: string[]
    avatarUrl?: string | null
    avatarEmoji?: string | null
    avatarBackground?: string | null
    icon?: CatalogIcon | null
    payload: Record<string, string>
}

@ViewExtensionProvider(ALL_CATALOG_PROVIDER)
export class AllCatalogViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly marketplace: XpertMarketplaceService,
        private readonly applications: PluginApplicationService,
        private readonly templates: XpertTemplateService,
        private readonly skills: SkillRepositoryIndexService,
        private readonly connectors: ConnectorService,
        private readonly workspaces: XpertWorkspaceAccessService
    ) {}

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
        if (!this.supports(context) || slot !== ALL_CATALOG_SLOT) return []
        return [
            {
                key: 'directory',
                title: { en_US: 'All resources', zh_Hans: '全部资源' },
                hostType: 'organization',
                slot: ALL_CATALOG_SLOT,
                source: { provider: ALL_CATALOG_PROVIDER },
                refreshable: true,
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'all-catalog' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: {
                        supportsSearch: true,
                        supportsParameters: true,
                        supportsPagination: true,
                        defaultPageSize: 12
                    }
                },
                clientCommands: [{ key: 'open' }, { key: 'request-access' }]
            }
        ]
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'all-catalog', 'All resource catalog')
    }

    async getViewData(context: XpertResolvedViewHostContext, _viewKey: string, query: XpertViewQuery) {
        this.ensureSupported(context)
        const parsed = querySchema.safeParse({
            ...(query.search === undefined ? {} : { search: query.search }),
            ...(query.parameters ?? {})
        })
        if (!parsed.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))

        const input = parsed.data
        const workspace = input.workspaceId
            ? await this.workspaces.getAccess(input.workspaceId).then((access) => {
                  if (access.workspace.organizationId !== context.organizationId) throw new ForbiddenException()
                  return access.workspace
              })
            : null
        const search = input.search?.toLocaleLowerCase() ?? ''

        const sources = await Promise.allSettled([
            this.marketplace
                .findCards({ search: input.search, skip: 0, take: 100, sort: 'match' })
                .then((result) => result.items.map((item) => expertItem(item, search)).filter(isCatalogItem)),
            this.applications
                .getCatalog()
                .then((items) => items.map((item) => applicationItem(item, search)).filter(isCatalogItem)),
            this.templates
                .getCatalog(RequestContext.getLanguageCode(), {
                    assistantsOnly: true,
                    offset: 0,
                    limit: 100,
                    search: input.search
                })
                .then(async (result) => {
                    const items = await Promise.all(
                        result.items.map(async (item) => {
                            const catalogItem = templateItem(item, search)
                            if (
                                catalogItem?.avatarUrl &&
                                catalogItem.avatarUrl.startsWith('/api/xpert-template/catalog-avatar/')
                            ) {
                                const avatar = await this.templates
                                    .getCatalogAvatar(item.id, RequestContext.getLanguageCode())
                                    .catch(() => null)
                                catalogItem.avatarUrl = avatar?.url ?? null
                            }
                            return catalogItem
                        })
                    )
                    return items.filter(isCatalogItem)
                }),
            this.skills
                .findMarketplace({ skip: 0, take: 100, order: { updatedAt: 'DESC' } }, input.search)
                .then((result) => result.items.map((item) => skillItem(item, search)).filter(isCatalogItem)),
            workspace
                ? Promise.all([
                      this.connectors.definitionsForScope({ type: 'workspace', workspaceId: workspace.id }),
                      this.connectors.listBindings({ type: 'workspace', workspaceId: workspace.id })
                  ])
                      .then(([definitions, bindings]) => {
                          const connected = new Set(bindings.map((binding) => binding.provider))
                          return definitions.map((definition) =>
                              connectorItem(definition, connected.has(definition.provider), search)
                          )
                      })
                      .then((items) => items.filter(isCatalogItem))
                : Promise.resolve([] as AllCatalogItem[])
        ])

        const [experts, applications, templates, skills, connectors] = sources.map((source) =>
            source.status === 'fulfilled' ? source.value : []
        ) as AllCatalogItem[][]
        const partial = sources.some((source) => source.status === 'rejected')
        const rows = interleave([experts, applications, templates, skills, connectors])
        if (input.sort === 'name') {
            const collator = new Intl.Collator(RequestContext.getLanguageCode(), { numeric: true, sensitivity: 'base' })
            rows.sort((left, right) => collator.compare(left.title, right.title))
        }
        const items = rows.slice(input.skip, input.skip + input.take)
        return { items, total: rows.length, hasMore: input.skip + items.length < rows.length, partial }
    }

    private ensureSupported(context: XpertResolvedViewHostContext) {
        if (!this.supports(context)) throw new ForbiddenException()
    }
}

function interleave(groups: AllCatalogItem[][]) {
    const result: AllCatalogItem[] = []
    const length = Math.max(0, ...groups.map((group) => group.length))
    for (let index = 0; index < length; index++) {
        for (const group of groups) if (group[index]) result.push(group[index])
    }
    return result
}

function matches(search: string, values: unknown[]) {
    return (
        !search ||
        values
            .filter((value): value is string => typeof value === 'string')
            .join(' ')
            .toLocaleLowerCase()
            .includes(search)
    )
}

function text(value: unknown) {
    if (typeof value === 'string') return value
    if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
    const values = Object.values(value).filter((item): item is string => typeof item === 'string')
    return values[0] ?? ''
}

function safeIcon(value: unknown): CatalogIcon | null {
    if (!value || typeof value !== 'object') return null
    const icon = value as { type?: unknown; value?: unknown; color?: unknown }
    if (typeof icon.type !== 'string' || typeof icon.value !== 'string') return null
    if (icon.type === 'image' && !/^data:image\//i.test(icon.value) && !/^https?:\/\//i.test(icon.value)) return null
    return {
        type: icon.type,
        value: icon.value,
        ...(typeof icon.color === 'string' ? { color: icon.color } : {})
    }
}

function expertItem(
    item: Awaited<ReturnType<XpertMarketplaceService['findCards']>>['items'][number],
    search: string
): AllCatalogItem | null {
    const avatar = avatarForChat(item.xpert.avatar)
    const title = item.xpert.title || item.xpert.titleCN || item.xpert.name || ''
    const description = text(item.marketplace?.summary) || text(item.xpert.description)
    const tags = [...(item.marketplace?.capabilityTags ?? []), ...(item.marketplace?.technical?.categories ?? [])]
    const usable = ['owned', 'accessible', 'approved'].includes(item.accessStatus)
    if (!matches(search, [title, description, tags.join(' '), item.xpert.name])) return null
    return {
        id: `expert:${item.xpert.id}`,
        kind: 'experts',
        title,
        description,
        publisher: text(item.xpert.createdBy?.username) || 'Organization expert',
        action: usable ? 'open' : 'request',
        disabled: item.accessStatus === 'requested',
        tags,
        avatarUrl: avatar?.url ?? null,
        avatarEmoji: avatar?.emoji?.unified ?? avatar?.emoji?.id ?? null,
        avatarBackground: avatar?.background ?? null,
        payload: { id: item.xpert.id, slug: item.xpert.slug, access: item.accessStatus }
    }
}

function applicationItem(
    item: Awaited<ReturnType<PluginApplicationService['getCatalog']>>[number],
    search: string
): AllCatalogItem | null {
    const title = text(item.application.displayName) || item.application.appName
    const presentation = item.application.config.presentation
    const description = text(presentation?.tagline) || text(item.application.description)
    const ready = item.status.status === 'ready'
    if (!matches(search, [title, description, item.application.pluginName, ...(item.marketplace.tags ?? [])]))
        return null
    return {
        id: `application:${item.application.id}`,
        kind: 'applications',
        title,
        description,
        publisher: text(presentation?.developer) || item.application.pluginName,
        action: ready && item.status.assistantSlug ? 'open' : 'details',
        disabled: item.status.status === 'initializing',
        tags: [item.marketplace.category, ...(item.marketplace.tags ?? [])].filter((value): value is string => !!value),
        icon: safeIcon(item.application.icon),
        payload: {
            pluginName: item.application.pluginName,
            appName: item.application.appName,
            ...(item.status.assistantSlug ? { assistantSlug: item.status.assistantSlug } : {})
        }
    }
}

function templateItem(
    item: Awaited<ReturnType<XpertTemplateService['getCatalog']>>['items'][number],
    search: string
): AllCatalogItem | null {
    const avatar = avatarForChat(item.avatar)
    const title = text(item.title) || text(item.name)
    const description = text(item.description)
    if (!matches(search, [title, description, item.category, item.pluginName])) return null
    return {
        id: `template:${item.id}`,
        kind: 'templates',
        title,
        description,
        publisher: item.pluginDisplayName || item.pluginName || 'Xpert',
        action: 'create',
        tags: item.category ? [item.category] : [],
        avatarUrl: avatar?.url ?? null,
        avatarEmoji: avatar?.emoji?.unified ?? avatar?.emoji?.id ?? null,
        payload: { id: item.id }
    }
}

function skillItem(
    item: Awaited<ReturnType<SkillRepositoryIndexService['findMarketplace']>>['items'][number],
    search: string
): AllCatalogItem | null {
    const title = item.name || item.skillId || item.skillPath
    const description = item.description || ''
    if (!matches(search, [title, description, item.skillId, item.skillPath, ...(item.tags ?? [])])) return null
    return {
        id: `skill:${item.id}`,
        kind: 'skills',
        title,
        description,
        publisher: item.publisher?.displayName || item.publisher?.name || item.publisher?.handle,
        action: 'details',
        tags: item.tags ?? [],
        payload: { id: item.id, skillId: item.skillId }
    }
}

function connectorItem(
    definition: Awaited<ReturnType<ConnectorService['definitionsForScope']>>[number],
    connected: boolean,
    search: string
): AllCatalogItem | null {
    const title = text(definition.label) || definition.provider
    const description = text(definition.description)
    if (!matches(search, [title, description, definition.provider])) return null
    return {
        id: `connector:${definition.provider}`,
        kind: 'connectors',
        title,
        description,
        publisher: connected ? 'Connected' : 'Not connected',
        action: 'details',
        disabled: !!definition.unavailable,
        icon: safeIcon(definition.icon),
        payload: { provider: definition.provider }
    }
}

function isCatalogItem(item: AllCatalogItem | null): item is AllCatalogItem {
    return item !== null
}
