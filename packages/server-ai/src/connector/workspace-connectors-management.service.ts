import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { createHash } from 'node:crypto'
import { RequestContext, XpertToolProviderRegistry } from '@xpert-ai/plugin-sdk'
import type { ConnectorBinding, ConnectorScope, ConnectorStrategyDefinition } from '@xpert-ai/plugin-sdk'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { LOADED_PLUGINS, type LoadedPluginRecord, normalizePluginName } from '@xpert-ai/server-core'
import { Inject, Optional } from '@nestjs/common'
import { ListPluginResourceComponentStatesQuery } from '../plugin-resource/queries/list-component-states.query'
import { readLoadedPluginResourceCatalog } from '../plugin-resource/catalog/plugin-resource-components'
import { ConnectorService } from './connector.service'
import { WorkspaceManagementTargetResolver } from '../xpert-workspace/workspace-management-target-resolver.service'
import { effectiveLoadedPlugins } from '../plugin-resource/catalog/effective-loaded-plugins'
import type {
    WorkspaceConnectorsCatalogInput,
    WorkspaceConnectorHealthInput,
    WorkspaceConnectorInspectInput,
    WorkspacePluginResourcesCatalogInput
} from './workspace-connectors-management.schemas'

const MAX_PAGE_SIZE = 50
const MAX_COMPONENTS = 500
type ManagementStatus = 'ok' | 'not_found' | 'ambiguous' | 'rejected' | 'unavailable' | 'conflict'
type ManagementResult = { status: ManagementStatus; summary: string; [key: string]: unknown }

function text(value: unknown, limit = 500): string | undefined {
    return typeof value === 'string' && value.trim()
        ? value
              .replace(/[\u0000-\u001f\u007f]/g, ' ')
              .trim()
              .slice(0, limit)
        : undefined
}
function digest(value: unknown) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
function safeI18n(value: unknown) {
    if (typeof value === 'string') return text(value, 300) ?? ''
    if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
    const record = value as Record<string, unknown>
    return {
        ...(text(record.en_US, 300) ? { en_US: text(record.en_US, 300) } : {}),
        ...(text(record.zh_Hans, 300) ? { zh_Hans: text(record.zh_Hans, 300) } : {})
    }
}
function safeProfile(profile: unknown) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return null
    const value = profile as Record<string, unknown>
    return {
        ...(text(value.name, 200) ? { name: text(value.name, 200) } : {}),
        ...(text(value.avatarUrl, 1000) ? { avatarUrl: text(value.avatarUrl, 1000) } : {})
    }
}
function safeConnector(connector: ConnectorBinding) {
    return {
        id: connector.id,
        provider: text(connector.provider, 200),
        scopeType: connector.scopeType ?? null,
        authorizationMode: connector.authorizationMode ?? null,
        status: connector.status,
        authMethodId: text(connector.authMethodId, 200) ?? null,
        connectorVersion: text(connector.connectorVersion, 200) ?? null,
        appIntegrationId: text(connector.appIntegrationId, 200) ?? null,
        profile: safeProfile(connector.profile),
        scopes: Array.isArray(connector.scopes)
            ? connector.scopes
                  .slice(0, 50)
                  .map((item) => text(item, 200))
                  .filter(Boolean)
            : [],
        expiresAt: connector.expiresAt ?? null,
        connectedAt: connector.connectedAt ?? null,
        disconnectedAt: connector.disconnectedAt ?? null,
        createdAt: connector.createdAt ?? null,
        updatedAt: connector.updatedAt ?? null
    }
}
function healthFor(status: string | undefined, providerAvailable = true) {
    if (!providerAvailable) return { status: 'unavailable', healthy: false, hasError: true }
    if (status === 'active') return { status: 'healthy', healthy: true, hasError: false }
    if (status === 'pending') return { status: 'pending', healthy: false, hasError: false }
    if (status === 'error' || status === 'expired') return { status: 'unhealthy', healthy: false, hasError: true }
    return { status: 'disconnected', healthy: false, hasError: false }
}
function safePluginStatus(value: unknown) {
    const status = text(value, 40)
    return status && ['ready', 'pending_auth', 'blocked', 'failed'].includes(status)
        ? status
        : status
          ? 'unknown'
          : null
}
function definitionLabel(definition: ConnectorStrategyDefinition) {
    return safeI18n(definition.label) || text(definition.provider, 200)
}

@Injectable()
export class WorkspaceConnectorsManagementService {
    constructor(
        private readonly connectors: ConnectorService,
        private readonly targetResolver: WorkspaceManagementTargetResolver,
        private readonly queryBus: QueryBus,
        private readonly toolProviderRegistry: XpertToolProviderRegistry,
        @Optional() @Inject(LOADED_PLUGINS) private readonly loadedPlugins: LoadedPluginRecord[] = []
    ) {}

    async catalog(projectId: string | undefined, input: WorkspaceConnectorsCatalogInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireConnectorView()
        const [bindings, definitions] = await Promise.all([
            this.connectors.listBindings({ type: 'workspace', workspaceId: target.target.workspaceId }),
            this.connectors.definitionsForScope({
                type: 'workspace',
                workspaceId: target.target.workspaceId
            } as ConnectorScope)
        ])
        const byProvider = new Map(bindings.map((binding) => [binding.provider, binding]))
        const search = input.search?.toLocaleLowerCase()
        const rows = definitions
            .map((definition) => {
                const binding = byProvider.get(definition.provider)
                const available = !definition.unavailable
                const health = healthFor(binding?.status, available)
                return {
                    id: binding?.id ?? null,
                    provider: definition.provider,
                    label: definitionLabel(definition),
                    description: safeI18n(definition.description),
                    installed: !!binding,
                    version: binding ? (text(binding.connectorVersion, 200) ?? null) : null,
                    connector: binding ? safeConnector(binding) : null,
                    status: binding?.status ?? health.status,
                    health,
                    available
                }
            })
            .filter(
                (row) =>
                    !search ||
                    [row.provider, JSON.stringify(row.label), JSON.stringify(row.description)].some((value) =>
                        value.toLocaleLowerCase().includes(search)
                    )
            )
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
        return {
            status: 'ok',
            summary: `Found ${rows.length} connector providers in the workspace.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            page,
            pageSize,
            total: rows.length,
            revision: digest(rows),
            items: rows.slice((page - 1) * pageSize, page * pageSize)
        }
    }

    async inspect(projectId: string | undefined, input: WorkspaceConnectorInspectInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireConnectorView()
        const bindings = await this.connectors.listBindings({
            type: 'workspace',
            workspaceId: target.target.workspaceId
        })
        const matches = bindings.filter((binding) =>
            input.connectorRef.id
                ? binding.id === input.connectorRef.id
                : binding.provider === input.connectorRef.provider
        )
        if (!matches.length)
            return { status: 'not_found', summary: 'No workspace connector matched the provided reference.' }
        if (matches.length > 1)
            return {
                status: 'ambiguous',
                summary: 'Multiple workspace connectors matched the provided provider.',
                candidates: matches.slice(0, 20).map(safeConnector)
            }
        const connector = matches[0]
        const definitions = await this.connectors.definitionsForScope({
            type: 'workspace',
            workspaceId: target.target.workspaceId
        } as ConnectorScope)
        const definition = definitions.find((item) => item.provider === connector.provider)
        const detail = {
            connector: safeConnector(connector),
            provider: definition
                ? {
                      label: definitionLabel(definition),
                      description: safeI18n(definition.description),
                      available: !definition.unavailable
                  }
                : null,
            health: healthFor(connector.status, Boolean(definition && !definition.unavailable))
        }
        const revision = digest(detail)
        if (input.expectedRevision && input.expectedRevision !== revision)
            return {
                status: 'conflict',
                summary: 'Connector state changed after it was inspected. Refresh before continuing.',
                code: 'revision_conflict',
                expectedRevision: input.expectedRevision,
                currentRevision: revision
            }
        return {
            status: 'ok',
            summary: `Inspected workspace connector ${connector.id}.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            ...detail,
            revision
        }
    }

    async health(projectId: string | undefined, input: WorkspaceConnectorHealthInput): Promise<ManagementResult> {
        const inspected = await this.inspect(projectId, input)
        if (inspected.status !== 'ok') return inspected
        return {
            ...inspected,
            summary: 'Reported persisted connector health without starting authorization or changing credentials.',
            health: inspected.health
        }
    }

    async pluginResourcesCatalog(
        projectId: string | undefined,
        input: WorkspacePluginResourcesCatalogInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requirePluginResourceView()
        if (input.xpertId && input.target !== 'xpert')
            return { status: 'rejected', summary: 'xpertId requires target=xpert.' }
        const targetKind = input.target ?? 'workspace'
        const effectivePlugins = effectiveLoadedPlugins(this.loadedPlugins)
        const names: string[] = [
            ...new Set(
                effectivePlugins
                    .map((plugin) =>
                        normalizePluginName(plugin.packageName ?? plugin.name ?? plugin.instance?.meta?.name ?? '')
                    )
                    .filter((name): name is string => Boolean(name))
            )
        ].filter((name) => !input.pluginName || name === normalizePluginName(input.pluginName))
        const rows: Record<string, unknown>[] = []
        for (const pluginName of names) {
            if (rows.length >= MAX_COMPONENTS) break
            const plugin = effectivePlugins.find(
                (item) =>
                    normalizePluginName(item.packageName ?? item.name ?? item.instance?.meta?.name ?? '') === pluginName
            )
            let catalog: ReturnType<typeof readLoadedPluginResourceCatalog>
            try {
                catalog = readLoadedPluginResourceCatalog(pluginName, effectivePlugins, this.toolProviderRegistry)
            } catch {
                continue
            }
            let states: any[] = []
            try {
                states = await this.queryBus.execute(
                    new ListPluginResourceComponentStatesQuery(pluginName, {
                        target: targetKind,
                        workspaceId: target.target.workspaceId,
                        xpertId: input.xpertId,
                        agentKey: input.agentKey
                    })
                )
            } catch {
                states = []
            }
            const stateByKey = new Map(states.map((state) => [`${state.componentType}:${state.componentKey}`, state]))
            for (const component of catalog.components) {
                if (rows.length >= MAX_COMPONENTS) break
                const state = stateByKey.get(`${component.componentType}:${component.componentKey}`)
                const installed = state?.installed === true
                const status = safePluginStatus(state?.status) ?? (installed ? 'installed' : 'not_installed')
                rows.push({
                    pluginName,
                    pluginVersion: text(catalog.pluginVersion ?? plugin?.instance?.meta?.version, 100) ?? null,
                    componentType: component.componentType,
                    componentKey: component.componentKey,
                    installed,
                    enabled: typeof state?.installation?.enabled === 'boolean' ? state.installation.enabled : null,
                    status,
                    runtimeType: state?.runtimeType ?? null,
                    staleDefinition: state?.staleDefinition === true,
                    health: {
                        status: state?.staleDefinition
                            ? 'degraded'
                            : installed && status === 'ready'
                              ? 'healthy'
                              : installed
                                ? 'pending'
                                : 'not_installed',
                        healthy: installed && !state?.staleDefinition && status === 'ready'
                    }
                })
            }
        }
        const search = input.search?.toLocaleLowerCase()
        const filtered = rows.filter(
            (row) =>
                !search ||
                [row.pluginName, row.pluginVersion, row.componentType, row.componentKey, row.status].some((value) =>
                    String(value ?? '')
                        .toLocaleLowerCase()
                        .includes(search)
                )
        )
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
        return {
            status: 'ok',
            summary: `Found ${filtered.length} plugin resources in the workspace.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            page,
            pageSize,
            total: filtered.length,
            items: filtered.slice((page - 1) * pageSize, page * pageSize)
        }
    }

    private requireConnectorView() {
        RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, true)
    }
    private requirePluginResourceView() {
        RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL, true)
    }
    private async resolveTarget(projectId?: string) {
        return this.targetResolver.resolve(projectId)
    }
}
