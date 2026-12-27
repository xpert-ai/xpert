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
import { builtinRemoteEntry } from '../view-extension/builtin-remote-entry'
import { ConnectorService } from '../connector/connector.service'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'

export const CONNECTOR_CATALOG_SLOT = 'organization.explore-connectors'
export const CONNECTOR_CATALOG_PROVIDER = 'platform.connector-catalog'

const querySchema = z
    .object({
        workspaceId: z.string().uuid(),
        search: z.string().trim().max(200).optional()
    })
    .strict()

@ViewExtensionProvider(CONNECTOR_CATALOG_PROVIDER)
export class ConnectorCatalogViewProvider implements IXpertViewExtensionProvider {
    constructor(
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
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT)
        )
    }

    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (!this.supports(context) || slot !== CONNECTOR_CATALOG_SLOT) return []
        return [
            {
                key: 'directory',
                title: { en_US: 'Connectors', zh_Hans: '连接器' },
                hostType: 'organization',
                slot: CONNECTOR_CATALOG_SLOT,
                source: { provider: CONNECTOR_CATALOG_PROVIDER },
                refreshable: true,
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'connector-catalog' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: { supportsSearch: true, supportsParameters: true }
                },
                clientCommands: [{ key: 'configure' }, { key: 'custom' }]
            }
        ]
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'connector-catalog', 'Connector catalog')
    }

    async getViewData(context: XpertResolvedViewHostContext, _viewKey: string, query: XpertViewQuery) {
        this.ensureSupported(context)
        const parsed = querySchema.safeParse({
            ...(query.search === undefined ? {} : { search: query.search }),
            ...(query.parameters ?? {})
        })
        if (!parsed.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))

        const workspace = await this.workspaces.getAccess(parsed.data.workspaceId)
        if (workspace.workspace.organizationId !== context.organizationId) throw new ForbiddenException()
        const scope = { type: 'workspace' as const, workspaceId: parsed.data.workspaceId }
        const [definitions, bindings] = await Promise.all([
            this.connectors.definitionsForScope(scope),
            this.connectors.listBindings(scope)
        ])
        const canManage = await this.workspaces.assertCanManage(parsed.data.workspaceId).then(
            () => true,
            () => false
        )
        const search = parsed.data.search?.toLocaleLowerCase()
        const bindingByProvider = new Map(bindings.map((binding) => [binding.provider, binding]))
        const items = definitions
            .map((definition) => {
                const binding = bindingByProvider.get(definition.provider)
                return {
                    provider: definition.provider,
                    label: definition.label,
                    description: definition.description,
                    icon: safeIcon(definition.icon),
                    unavailable: definition.unavailable ?? null,
                    status: binding?.status ?? 'disconnected',
                    profile: binding?.profile?.name || binding?.profile?.email || binding?.profile?.openId || null,
                    canConfigure: canManage && !definition.unavailable
                }
            })
            .filter((item) => {
                if (!search) return true
                const text = `${item.provider} ${stringifyI18n(item.label)} ${stringifyI18n(item.description)}`
                return text.toLocaleLowerCase().includes(search)
            })
        return { items, total: items.length, canManage }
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

function stringifyI18n(value: unknown) {
    if (typeof value === 'string') return value
    if (!value || typeof value !== 'object') return ''
    return Object.values(value)
        .filter((item): item is string => typeof item === 'string')
        .join(' ')
}

function safeIcon(icon: unknown) {
    if (!icon || typeof icon !== 'object') return null
    const value = icon as { type?: unknown; value?: unknown; color?: unknown }
    if (typeof value.type !== 'string' || typeof value.value !== 'string') return null
    if (value.type === 'image' && !/^data:image\//i.test(value.value) && !/^https?:\/\//i.test(value.value)) return null
    return {
        type: value.type,
        value: value.value,
        ...(typeof value.color === 'string' ? { color: value.color } : {})
    }
}
