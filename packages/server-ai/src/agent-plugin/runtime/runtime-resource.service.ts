import { dirname, join } from 'node:path'
import { In } from 'typeorm'
import { runtimeTemplateDescriptors, type RuntimeTemplateDescriptor } from '../templates/runtime-template'
import { connectorMcpAuth, matchesPortableMcpSchema } from '../connectors/agent-plugin-mcp'
import { AgentPluginConnectorService } from '../connectors/agent-plugin-connector.service'
import { publishedResourceVersion } from '../catalog/published-resource-version'
import { XpertToolsetCategoryEnum, XpertTypeEnum } from '@xpert-ai/contracts'
import type { RuntimeResourceSkillSource } from './runtime-resource-context'
// A reference is not an authorization grant. Resolve the actor and scope again on every run/call.
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { AgentMiddlewareRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { RuntimeResourceCatalogCache, type RuntimeCatalogInventory } from '../catalog/runtime-catalog.cache'
import type {
    IWFNMiddleware,
    IXpert,
    RuntimeResourceCatalog,
    RuntimeResourceCatalogPurpose,
    RuntimeResourceCatalogItem,
    RuntimeResourceKind,
    AgentPluginConnectorBinding,
    RuntimeResourcesSelection
} from '@xpert-ai/contracts'
import { t } from 'i18next'
import { isEqual } from 'lodash'
import { normalizeMiddlewareProvider } from '@xpert-ai/contracts'
import { AgentPluginService, resourceScope } from '../packages/agent-plugin.service'
import type { AgentPluginPackage, AgentResourceBinding } from '../persistence/agent-plugin.entity'
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { applyRuntimeResourceGraph } from './runtime-resource-graph'
import { discoverRuntimeResources, isResourceInGraph, type RuntimeResourceBinding } from './runtime-resource-discovery'
import { isSameXpertFamily } from '../../xpert/shared/index'
import { assertAssistantAudience } from '../../ai/assistant-audience'
import { isGroupRuntime } from '../../chat-group/group-runtime-context'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { visibleAgentPluginScopes } from '../shared/agent-plugin-scope'

import { parseRuntimeResources, sameRuntimeResources } from './runtime-resource-selection'
export { runtimeResourcesSchema } from './runtime-resource-selection'

export interface ResolvedRuntimeResources {
    selection: RuntimeResourcesSelection
    skillIds: string[]
    skillSources?: RuntimeResourceSkillSource[]
    toolsetIds: string[]
    middlewares: Array<{ key: string; entity: IWFNMiddleware }>
    experts: IXpert[]
    templates?: RuntimeTemplateDescriptor[]
}
export const emptyRuntimeResources = (): ResolvedRuntimeResources => ({
    selection: { revision: 0, resources: [] },
    skillIds: [],
    toolsetIds: [],
    middlewares: [],
    experts: []
})

@Injectable()
export class RuntimeResourceService {
    constructor(
        private readonly plugins: AgentPluginService,
        private readonly modules: ModuleRef,
        private readonly installations: AgentPluginInstallationsService,
        private readonly catalogCache: RuntimeResourceCatalogCache
    ) {}

    private async assistant(id: string, projectId?: string | null) {
        assertAssistantAudience(id)
        const assistant = await this.modules
            .get((await import('../../xpert/published-access/index')).PublishedXpertAccessService, {
                strict: false
            })
            .getAccessiblePublishedXpert(id, { relations: ['agent'] })
        if (projectId)
            await this.modules
                .get((await import('../../xpert-project/services/project-access.service')).XpertProjectAccessService, {
                    strict: false
                })
                .assertCanUseXpert(projectId, id)
        return assistant
    }

    async catalog(
        assistantId: string,
        query: {
            projectId?: string
            search?: string
            kind?: RuntimeResourceKind
            purpose?: RuntimeResourceCatalogPurpose
            references?: RuntimeResourcesSelection['resources']
            offset?: number
            limit?: number
        }
    ): Promise<RuntimeResourceCatalog> {
        const assistant = await this.assistant(assistantId, query.projectId)
        if (query.references) return this.selectedCatalog(assistantId, assistant, query.references, query.projectId)
        const principal = RequestContext.currentApiPrincipal()
        const key = await this.catalogCache.key({
            ...resourceScope(),
            userId: RequestContext.currentUserId(),
            roleId: RequestContext.currentRoleId(),
            language: RequestContext.getLanguageCode(),
            principal: principal && {
                type: principal.principalType,
                binding: principal.clientSecretBindingType,
                resourceScope: principal.resourceScope,
                owner: principal.ownerUserId,
                apiKeyId: principal.apiKey?.id,
                requestedUser: principal.requestedUserId,
                grantSource: principal.grantSource
            },
            assistantId,
            workspaceId: assistant.workspaceId,
            publishedAt: assistant.publishAt,
            updatedAt: assistant.updatedAt,
            projectId: query.projectId,
            kind: query.kind
        })
        return this.catalogCache.page(key, query, async () => {
            const inventory = await this.catalogCache.inventory(key, () => this.catalogInventory(assistant, query.kind))
            return this.catalogPage(assistantId, assistant, inventory, query)
        })
    }

    private async selectedCatalog(
        assistantId: string,
        assistant: IXpert,
        references: RuntimeResourcesSelection['resources'],
        projectId?: string
    ): Promise<RuntimeResourceCatalog> {
        if (!references.length) return { items: [], total: 0 }
        const scope = resourceScope()
        const requested = new Set(references.map((item) => `${item.bindingId}:${item.version}`))
        const [managed, installed] = await Promise.all([
            this.plugins.bindings.find({
                where: { ...scope, id: In(references.map((item) => item.bindingId)), enabled: true }
            }),
            this.installations.selectedCatalog(references, assistant.workspaceId)
        ])
        const bindings = new Map<string, RuntimeResourceBinding>()
        for (const binding of [
            ...managed.filter((item) => item.definition.kind !== 'agent_plugin'),
            ...installed.map((item) => item.binding)
        ]) {
            if (
                requested.has(`${binding.id}:${binding.version}`) &&
                binding.enabled &&
                (binding.definition.kind === 'agent_plugin' || binding.workspaceIds.includes(assistant.workspaceId))
            )
                bindings.set(binding.id, binding)
        }
        if (bindings.size < references.length) {
            const allManaged = await this.plugins.bindings.find({ where: scope })
            for (const kind of ['middleware', 'external_xpert'] as const) {
                for (const binding of await this.discover(assistant, allManaged, kind)) {
                    if (requested.has(`${binding.id}:${binding.version}`) && !bindings.has(binding.id))
                        bindings.set(binding.id, binding)
                }
                if (bindings.size === references.length) break
            }
        }
        const packages = new Map(installed.map(({ binding, pkg }) => [binding.id, pkg]))
        const connectors = await this.installations.catalogConnectorReferences(installed, assistant)
        const items: RuntimeResourceCatalogItem[] = []
        for (const reference of references) {
            const binding = bindings.get(reference.bindingId)
            if (!binding) continue
            const pkg = packages.get(binding.id)
            const item = await this.describe(binding, assistant, pkg, pkg ? connectors.get(pkg.id) : undefined)
            if (binding.definition.kind !== 'agent_plugin') {
                try {
                    await this.resolve(assistantId, { revision: 0, resources: [reference] }, projectId)
                } catch (error) {
                    if (
                        !(
                            error instanceof ForbiddenException ||
                            error instanceof BadRequestException ||
                            error instanceof ConflictException
                        )
                    )
                        throw error
                    item.status = 'unavailable'
                }
            }
            items.push(item)
        }
        await this.describeMiddlewareViews(items, [...bindings.values()], assistantId, projectId)
        return { items, total: items.length }
    }

    private async catalogInventory(assistant: IXpert, kind?: RuntimeResourceKind): Promise<RuntimeCatalogInventory> {
        const managed =
            kind === 'agent_plugin'
                ? []
                : await this.plugins.bindings.find({
                      where: resourceScope(),
                      order: { title: 'ASC', id: 'ASC' }
                  })
        const installed =
            !kind || kind === 'agent_plugin' ? await this.installations.catalogInventory(assistant.workspaceId) : []
        const bindings = [
            ...managed.filter((binding) => binding.definition.kind !== 'agent_plugin'),
            ...installed.map(({ binding }) => binding)
        ]
        const candidates: RuntimeResourceBinding[] = bindings.filter((binding) => {
            return (
                binding.enabled &&
                !binding.supersededById &&
                !isResourceInGraph(binding, assistant) &&
                (binding.definition.kind === 'agent_plugin' || binding.workspaceIds.includes(assistant.workspaceId)) &&
                (!kind || binding.definition.kind === kind)
            )
        })
        const discovered = await this.discover(assistant, bindings, kind, true)
        return {
            bindings,
            discovered,
            candidates,
            assistantPackages: installed
                .filter(({ pkg }) => pkg?.descriptor.extension?.role === 'assistant')
                .map(({ binding }) => binding.id)
        }
    }

    private async catalogPage(
        assistantId: string,
        assistant: IXpert,
        inventory: RuntimeCatalogInventory,
        query: {
            projectId?: string
            search?: string
            purpose?: RuntimeResourceCatalogPurpose
            offset?: number
            limit?: number
        }
    ): Promise<RuntimeResourceCatalog> {
        const { bindings, discovered } = inventory
        const candidates = inventory.candidates.filter(
            (binding) => query.purpose === 'selection' || !inventory.assistantPackages.includes(binding.id)
        )
        const matching = [...candidates, ...discovered].filter(
            (binding) =>
                !query.search ||
                `${binding.title} ${typeof binding.description === 'string' ? binding.description : Object.values(binding.description ?? {}).join(' ')}`
                    .toLowerCase()
                    .includes(query.search.toLowerCase())
        )
        matching.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
        const offset = query.offset ?? 0
        const page = matching.slice(offset, offset + (query.limit ?? 50))
        const packageIds = page.flatMap(({ definition }) =>
            definition.kind === 'agent_plugin' ? [definition.packageId] : []
        )
        const packages = new Map((await this.installations.catalogPackages(packageIds)).map((pkg) => [pkg.id, pkg]))
        const pluginEntries = page.flatMap((binding) => {
            if (binding.definition.kind !== 'agent_plugin') return []
            const pkg = packages.get(binding.definition.packageId)
            return pkg ? [{ binding, pkg }] : []
        })
        const connectorReferences = await this.installations.catalogConnectorReferences(pluginEntries, assistant)
        const items: RuntimeResourceCatalogItem[] = []
        const discoveredIds = new Set(discovered.map(({ id }) => id))
        for (const binding of page) {
            const pkg =
                binding.definition.kind === 'agent_plugin' ? packages.get(binding.definition.packageId) : undefined
            const item = await this.describe(
                binding,
                assistant,
                pkg,
                pkg ? (connectorReferences.get(pkg.id) ?? {}) : undefined
            )
            if (binding.definition.kind !== 'agent_plugin' && !discoveredIds.has(binding.id)) {
                try {
                    const resolved = await this.resolve(
                        assistantId,
                        { revision: 0, resources: [{ bindingId: binding.id, version: binding.version }] },
                        query.projectId
                    )
                    if (binding.definition.kind === 'external_xpert') item.avatar = resolved.experts[0]?.avatar
                } catch {
                    item.status = 'unavailable'
                    item.diagnostics.push({
                        component: binding.id,
                        code: 'unavailable',
                        message: t('server-ai:Error.AgentResourceUnavailable', {
                            defaultValue: 'This resource is no longer available.'
                        })
                    })
                }
            }
            items.push(item)
        }
        await this.describeMiddlewareViews(items, [...bindings, ...discovered], assistantId, query.projectId)
        return { items, total: matching.length }
    }

    private async describeMiddlewareViews(
        items: RuntimeResourceCatalogItem[],
        bindings: RuntimeResourceBinding[],
        assistantId: string,
        projectId?: string
    ) {
        const registry = this.modules.get(AgentMiddlewareRegistry, { strict: false })
        const strategies = registry.list(resourceScope().organizationId)
        const features = new Map<string, string[]>()
        for (const item of items) {
            if (item.kind !== 'middleware') continue
            item.views = []
            const definition = bindings.find((binding) => binding.id === item.bindingId)?.definition
            if (definition?.kind !== 'middleware') continue
            const meta = strategies.find(
                (strategy) =>
                    normalizeMiddlewareProvider(strategy.meta.name) === normalizeMiddlewareProvider(definition.provider)
            )?.meta
            features.set(item.bindingId, meta?.features ?? [])
        }
        const keys = [...new Set([...features.values()].flat())]
        if (!keys.length) return
        const views = await this.modules
            .get((await import('@xpert-ai/server-core')).ViewExtensionService, { strict: false })
            .listFeatureViewSummaries(
                'agent',
                assistantId,
                keys,
                projectId ? { runtimeScope: { projectId } } : undefined
            )
        for (const item of items) {
            const required = features.get(item.bindingId)
            if (required)
                item.views = views.filter((view) => view.requiredFeatures.some((key) => required.includes(key)))
        }
    }

    private async discover(
        assistant: IXpert,
        bindings: RuntimeResourceBinding[],
        kind?: RuntimeResourceKind,
        catalog = false
    ) {
        if (kind === 'agent_plugin') return []
        const experts =
            !kind || kind === 'external_xpert'
                ? await this.modules
                      .get((await import('../../xpert/published-access/index')).PublishedXpertAccessService, {
                          strict: false
                      })
                      .findAccessiblePublishedResources(assistant.id, {
                          where: { type: XpertTypeEnum.Agent },
                          relations: ['agent']
                      })
                : []
        return discoverRuntimeResources({
            scope: resourceScope(),
            assistant,
            bindings,
            experts,
            kind,
            catalog,
            registry: this.modules.get(AgentMiddlewareRegistry, { strict: false })
        })
    }

    private async describe(
        binding: RuntimeResourceBinding,
        assistant: IXpert,
        pkg?: AgentPluginPackage,
        catalogReferences?: { [server: string]: AgentPluginConnectorBinding }
    ): Promise<RuntimeResourceCatalogItem> {
        const { workspaceId, id: assistantId } = assistant
        const base: RuntimeResourceCatalogItem = {
            bindingId: binding.id,
            version: binding.version,
            kind: binding.definition.kind,
            title: binding.title,
            description: binding.description,
            icon: binding.icon,
            avatar: binding.avatar,
            iconDefinition: binding.iconDefinition,
            status: 'ready',
            diagnostics: [],
            components: []
        }
        const definition = binding.definition
        const registry = this.modules.get(AgentMiddlewareRegistry, { strict: false })
        if (definition.kind === 'middleware') {
            base.iconDefinition = registry
                .list(resourceScope().organizationId)
                .find(
                    (strategy) =>
                        normalizeMiddlewareProvider(strategy.meta.name) ===
                        normalizeMiddlewareProvider(definition.provider)
                )?.meta.icon
        }
        if (binding.definition.kind === 'agent_plugin') {
            if (!pkg) {
                base.status = 'unavailable'
                return base
            }
            base.diagnostics = [...pkg.descriptor.diagnostics]
            base.icon = pkg.descriptor.extension?.interface?.icon
            base.status = base.diagnostics.length ? 'partial' : 'ready'
            base.components = [
                ...(pkg.descriptor.pipelineTemplates ?? []).map(({ declaration }) => ({
                    key: declaration.key,
                    kind: 'pipeline_template' as const,
                    status: 'ready' as const
                })),
                ...(pkg.descriptor.appConfig
                    ? [{ key: pkg.descriptor.name, kind: 'application' as const, status: 'ready' as const }]
                    : []),
                ...(pkg.descriptor.extension?.projectTypes ?? []).map(({ key }) => ({
                    key,
                    kind: 'project_type' as const,
                    status: 'ready' as const
                })),
                ...(pkg.descriptor.projectApps ?? []).map(({ declaration }) => ({
                    key: declaration.key,
                    kind: 'project_app' as const,
                    status: 'ready' as const
                })),
                ...(pkg.descriptor.extension?.role === 'assistant'
                    ? []
                    : (pkg.descriptor.templates ?? []).map(({ key }) => ({
                          key,
                          kind: 'assistant_template' as const,
                          title: pkg.descriptor.templateCatalog?.[key]?.title || key,
                          description: pkg.descriptor.templateCatalog?.[key]?.description,
                          status: 'ready' as const
                      }))),
                ...pkg.descriptor.skills.map(({ key }) => ({ key, kind: 'skill' as const, status: 'ready' as const })),
                ...pkg.descriptor.servers.map(({ key }) => ({ key, kind: 'mcp' as const, status: 'ready' as const })),
                ...(pkg.descriptor.extension?.middlewares ?? []).map(({ key }) => ({
                    key,
                    kind: 'middleware' as const,
                    status: 'ready' as const
                })),
                ...(pkg.descriptor.extension?.experts ?? []).map(({ key }) => ({
                    key,
                    kind: 'external_xpert' as const,
                    status: 'ready' as const
                }))
            ]
            if (!base.components.length) base.status = 'unavailable'
            const requirements = binding.definition.connectorServers ?? pkg.descriptor.extension?.connectors ?? {}
            const references =
                catalogReferences ??
                (await this.installations
                    .connectorReferences(pkg, binding, { id: assistantId, workspaceId })
                    .catch(() => ({})))
            for (const key of Object.keys(requirements)) {
                const reference = references[key]
                const status = reference
                    ? await this.modules
                          .get(AgentPluginConnectorService, { strict: false })
                          .status(reference, assistantId)
                          .catch(() => 'configuration_required' as const)
                    : 'configuration_required'
                const component = base.components.find((item) => item.kind === 'mcp' && item.key === key)
                if (component) component.status = status
                if (status !== 'ready') base.status = status
            }
            for (const expert of pkg.descriptor.extension?.experts ?? []) {
                const component = base.components.find(
                    (item) => item.key === expert.key && item.kind === 'external_xpert'
                )
                if (
                    !binding.definition.experts[expert.reference] ||
                    !binding.expertVersions?.[binding.definition.experts[expert.reference]]
                ) {
                    base.status = 'configuration_required'
                    if (component) component.status = 'configuration_required'
                    base.diagnostics.push({
                        component: expert.key,
                        code: 'configuration_required',
                        message: t('server-ai:Error.AgentResourceExpertMapping', { reference: expert.reference })
                    })
                } else {
                    try {
                        const id = binding.definition.experts[expert.reference]
                        await this.publishedExpert(id, binding.expertVersions[id], assistant)
                    } catch {
                        if (component) component.status = 'unavailable'
                        base.status = 'unavailable'
                    }
                }
            }
            try {
                for (const middleware of pkg.descriptor.extension?.middlewares ?? [])
                    this.plugins.validateMiddleware(
                        registry,
                        middleware.provider,
                        middleware.options ?? {},
                        resourceScope().organizationId
                    )
            } catch {
                base.status = 'unavailable'
            }
            // Older user-scoped OAuth installations require an explicit workspace reconfiguration.
            for (const key of binding.definition.oauthServers ?? []) {
                base.status = 'configuration_required'
                base.diagnostics.push({
                    component: key,
                    code: 'workspace_connection_required',
                    message: t('server-ai:Error.ConnectorWorkspaceConnectionRequired')
                })
                const component = base.components.find((item) => item.kind === 'mcp' && item.key === key)
                if (component) component.status = 'configuration_required'
            }
        }

        return base
    }

    async authorize(
        assistantId: string,
        reference: { bindingId: string; version: string; serverName: string; projectId?: string }
    ) {
        const assistant = await this.assistant(assistantId, reference.projectId)
        const resolved = await this.installations.reference(reference, assistant.workspaceId)
        if (!resolved) throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
        const { binding, pkg } = resolved
        if (binding.definition.kind === 'agent_plugin' && binding.definition.connectorServers?.[reference.serverName]) {
            const connector = (await this.installations.connectorReferences(pkg, binding, assistant))[
                reference.serverName
            ]
            if (!connector) throw new BadRequestException(t('server-ai:Error.AgentPluginConnectorConfiguration'))
            return this.modules
                .get(AgentPluginConnectorService, { strict: false })
                .authorization(connector, assistantId)
        }
        if (
            binding.definition.kind !== 'agent_plugin' ||
            !binding.definition.oauthServers?.includes(reference.serverName)
        )
            throw new BadRequestException(t('server-ai:Error.AgentResourceOAuthInvalid'))
        throw new BadRequestException(t('server-ai:Error.ConnectorWorkspaceConnectionRequired'))
    }

    async resolve(
        assistantId: string,
        selection: RuntimeResourcesSelection,
        projectId?: string | null
    ): Promise<ResolvedRuntimeResources> {
        const validated = parseRuntimeResources(selection)
        const scope = resourceScope()
        const assistant = await this.assistant(assistantId, projectId)
        const result = emptyRuntimeResources()
        result.selection = validated
        const packages = new Map<string, AgentResourceBinding['definition']>()
        const registry = this.modules.get(AgentMiddlewareRegistry, { strict: false })
        const addMiddleware = (key: string, provider: string, options: IWFNMiddleware['options']) => {
            this.plugins.validateMiddleware(registry, provider, options ?? {}, scope.organizationId)
            provider = normalizeMiddlewareProvider(provider)
            // Keep explicit plugin values until graph assembly can apply Assistant precedence.
            result.middlewares.push({
                key,
                entity: { id: key, key, type: WorkflowNodeTypeEnum.MIDDLEWARE, provider, options: options ?? {} }
            })
        }
        const addExpert = async (id: string, version: string | undefined) => {
            const expert = await this.publishedExpert(id, version, assistant)
            if (!result.experts.some((item) => item.id === expert.id)) result.experts.push(expert)
        }
        let discovered: Map<string, RuntimeResourceBinding> | undefined
        for (const reference of validated.resources) {
            let binding: RuntimeResourceBinding = await this.plugins.bindings.findOneBy({
                ...scope,
                id: reference.bindingId,
                version: reference.version,
                enabled: true
            })
            if (!binding) {
                binding = (await this.installations.reference(reference, assistant.workspaceId))?.binding
            }
            if (!binding) {
                if (!discovered) {
                    const managed = await this.plugins.bindings.find({ where: scope })
                    discovered = new Map((await this.discover(assistant, managed)).map((item) => [item.id, item]))
                }
                const candidate = discovered.get(reference.bindingId)
                if (candidate?.version === reference.version) binding = candidate
            }
            if (
                !binding ||
                (binding.definition.kind !== 'agent_plugin' && !binding.workspaceIds.includes(assistant.workspaceId))
            )
                throw new ForbiddenException(
                    t('server-ai:Error.AgentResourceUnavailable', {
                        defaultValue: 'This resource is no longer available.'
                    })
                )
            const definition = binding.definition
            if (definition.kind === 'middleware')
                addMiddleware(`resource_${binding.id}`, definition.provider, definition.options)
            else if (definition.kind === 'external_xpert')
                await addExpert(definition.xpertId, binding.expertVersions?.[definition.xpertId])
            else {
                if (packages.has(definition.packageId)) {
                    if (!isEqual(packages.get(definition.packageId), definition))
                        throw new BadRequestException(t('server-ai:Error.AgentResourceConflict'))
                    continue
                }
                if (definition.oauthServers?.length)
                    throw new BadRequestException(t('server-ai:Error.ConnectorWorkspaceConnectionRequired'))
                packages.set(definition.packageId, definition)
                const pkg = await this.installations.package(binding, assistant.workspaceId)
                result.templates ??= []
                result.templates.push(...(await runtimeTemplateDescriptors(pkg, reference)))
                for (const middleware of pkg.descriptor.extension?.middlewares ?? [])
                    addMiddleware(`resource_${binding.id}_${middleware.key}`, middleware.provider, middleware.options)
                for (const expert of pkg.descriptor.extension?.experts ?? [])
                    await addExpert(
                        definition.experts[expert.reference],
                        binding.expertVersions?.[definition.experts[expert.reference]]
                    )
                const { installation } = await this.installations.prepare(reference, assistant)
                result.skillIds.push(...installation.skills)
                result.skillSources ??= []
                pkg.descriptor.skills.forEach((skill, index) => {
                    const id = installation.skills[index]
                    if (id && !result.skillSources.some((source) => source.id === id))
                        result.skillSources.push({
                            id,
                            name: skill.key,
                            description: skill.description,
                            rootPath: join(pkg.rootPath, dirname(skill.path)),
                            runtimePath: `agent-plugins/${pkg.id}/${skill.key}`,
                            origin: { type: 'plugin', id: pkg.id },
                            version: pkg.digest
                        })
                })
                const toolsets = this.plugins.packages.manager.getRepository(
                    (await import('../../xpert-toolset/xpert-toolset.entity')).XpertToolset
                )
                for (const [index, server] of pkg.descriptor.servers.entries()) {
                    const id = installation.toolsets[index]
                    const toolset = id
                        ? await toolsets.findOneBy({ ...scope, id, workspaceId: assistant.workspaceId })
                        : null
                    if (
                        !toolset ||
                        toolset.category !== XpertToolsetCategoryEnum.MCP ||
                        toolset.options?.needSandbox !== false ||
                        toolset.options?.pluginManaged !== false ||
                        !matchesPortableMcpSchema(
                            toolset.schema,
                            server,
                            !!definition.oauthServers?.includes(server.key),
                            connectorMcpAuth(
                                installation.connectors?.[server.key],
                                definition.connectorServers?.[server.key]
                            )
                        )
                    ) {
                        throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
                    }
                    result.toolsetIds.push(id)
                }
            }
        }
        result.skillIds = [...new Set(result.skillIds)]
        result.toolsetIds = [...new Set(result.toolsetIds)]
        applyRuntimeResourceGraph(
            assistant.graph ?? { nodes: [], connections: [] },
            assistant.agent ?? { key: assistant.id },
            result,
            (provider) => registry.get(provider, scope.organizationId).meta
        )
        return result
    }

    private async publishedExpert(id: string, version: string | undefined, assistant: IXpert) {
        if (!id || !version) throw new BadRequestException(t('server-ai:Error.AgentResourceConfigurationRequired'))
        if (id === assistant.id) throw new BadRequestException(t('server-ai:Error.AgentResourceSelfReference'))
        const access = this.modules.get(
            (await import('../../xpert/published-access/index')).PublishedXpertAccessService,
            { strict: false }
        )
        const expert = await access.getAccessiblePublishedResource(id, assistant.id)
        if (isSameXpertFamily(expert, assistant))
            throw new BadRequestException(t('server-ai:Error.AgentResourceSelfReference'))
        if (publishedResourceVersion(expert.publishAt) !== version)
            throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
        return expert
    }

    /** MCP App RPCs outlive the originating run, so their signed token is not enough. */
    async assertToolsetAccess(toolset: {
        id?: string
        tenantId?: string
        organizationId?: string
        workspaceId?: string
    }) {
        if (!toolset.id || !toolset.tenantId || !toolset.organizationId) return
        const bindings = await this.plugins.bindings.find({
            where: visibleAgentPluginScopes({ tenantId: toolset.tenantId, organizationId: toolset.organizationId })
        })
        const owners = bindings.filter((binding) =>
            Object.values(binding.installations).some((installation) => installation.toolsets.includes(toolset.id))
        )
        if (!owners.length) return
        const scope = resourceScope()
        const binding = owners.find((item) => item.enabled)
        if (
            !binding ||
            scope.tenantId !== toolset.tenantId ||
            scope.organizationId !== toolset.organizationId ||
            binding.definition.kind !== 'agent_plugin' ||
            !!binding.definition.oauthServers?.length
        )
            throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
        await this.modules
            .get((await import('../../xpert-workspace/workspace-access.service')).XpertWorkspaceAccessService, {
                strict: false
            })
            .assertCanRun(toolset.workspaceId)
        const pkg = await this.installations.package(binding, toolset.workspaceId)
        const index = binding.installations[toolset.workspaceId]?.toolsets.indexOf(toolset.id) ?? -1
        const server = pkg.descriptor.servers[index]
        const current = await this.plugins.packages.manager
            .getRepository((await import('../../xpert-toolset/xpert-toolset.entity')).XpertToolset)
            .findOneBy({ ...scope, id: toolset.id, workspaceId: toolset.workspaceId })
        if (
            !server ||
            !current ||
            !matchesPortableMcpSchema(
                current.schema,
                server,
                !!binding.definition.oauthServers?.includes(server.key),
                connectorMcpAuth(
                    binding.installations[toolset.workspaceId]?.connectors?.[server.key],
                    binding.definition.connectorServers?.[server.key]
                )
            )
        )
            throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
    }

    async read(conversationId: string) {
        const conversation = await this.modules
            .get((await import('../../chat-conversation/conversation.service')).ChatConversationService, {
                strict: false
            })
            .assertAccess(conversationId)
        assertAssistantAudience(conversation.xpertId)
        return conversation.options?.runtimeResources ?? { revision: 0, resources: [] }
    }

    async update(conversationId: string, selection: RuntimeResourcesSelection) {
        const conversations = this.modules.get(
            (await import('../../chat-conversation/conversation.service')).ChatConversationService,
            { strict: false }
        )
        const conversation = await conversations.assertAccess(conversationId, 'contribute')
        await this.resolve(conversation.xpertId, selection, conversation.projectId)
        return conversations.repository.manager.transaction(async (manager) => {
            const locked = await manager.findOneOrFail(
                (await import('../../chat-conversation/conversation.entity')).ChatConversation,
                { where: { id: conversationId, ...resourceScope() }, lock: { mode: 'pessimistic_write' } }
            )
            const revision = locked.options?.runtimeResources?.revision ?? 0
            if (selection.revision !== revision)
                throw new ConflictException(
                    t('server-ai:Error.AgentResourceRevisionConflict', {
                        defaultValue: 'Resources changed in another session. Reload and try again.'
                    })
                )
            const next = { revision: revision + 1, resources: selection.resources }
            locked.options = { ...locked.options, runtimeResources: next }
            await manager.save(locked)
            return next
        })
    }

    async prepare(conversationId: string, input: unknown, restoreSnapshot: boolean) {
        const conversations = this.modules.get(
            (await import('../../chat-conversation/conversation.service')).ChatConversationService,
            { strict: false }
        )
        const conversation = await conversations.assertAccess(conversationId, 'contribute')
        assertAssistantAudience(conversation.xpertId)
        // Group deliveries carry their own validated Composer selection. It must not
        // overwrite or inherit another member's selection on the shared runtime.
        const groupDelivery = isGroupRuntime(conversationId)
        let selection = (!groupDelivery && conversation.options?.runtimeResources) || { revision: 0, resources: [] }
        if (input !== undefined) {
            const requested = parseRuntimeResources(input)
            if (restoreSnapshot || groupDelivery) selection = requested
            else if (!conversation.options?.runtimeResources) selection = await this.update(conversationId, requested)
            else if (!sameRuntimeResources(requested, selection))
                throw new ConflictException(t('server-ai:Error.AgentResourceRevisionConflict'))
        }
        if (!selection.resources.length) return { ...emptyRuntimeResources(), selection }
        return this.resolve(conversation.xpertId, selection, conversation.projectId)
    }
}
