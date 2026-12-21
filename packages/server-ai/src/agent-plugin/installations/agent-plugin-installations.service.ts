// References stay pinned across upgrades. Catalog reads never provision workspace resources;
// execution prepares only the selected, scope-authorized package and never creates Connector grants.
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Raw, Repository, type EntityManager } from 'typeorm'
import {
    PLUGIN_COMPONENT_TYPE,
    type InstalledAgentPlugin,
    type IXpert,
    type RuntimeResourceReference
} from '@xpert-ai/contracts'
import { t } from 'i18next'
import { AgentPluginPackage, AgentResourceBinding } from '../persistence/agent-plugin.entity'
import { AgentPluginConnectorService } from '../connectors/agent-plugin-connector.service'
import {
    PluginResourceInstallerService,
    type RuntimeComponent
} from '../../plugin-resource/installation/plugin-resource-installer.service'
import { SkillPackage } from '../../skill-package/skill-package.entity'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { agentPluginScope, agentPluginScopeWhere, visibleAgentPluginScopes } from '../shared/agent-plugin-scope'
import type { ProjectPluginRead } from '../catalog/project-plugin-read'
import { importedPluginBinding, installedPluginBindings } from '../catalog/installed-plugin-catalog'
import { connectorMcpAuth, portableMcpSchema } from '../connectors/agent-plugin-mcp'
import { readInstalledPluginDetails, readInstalledPluginInventory } from '../catalog/installed-plugin-inventory'

@Injectable()
export class AgentPluginInstallationsService {
    constructor(
        @InjectRepository(AgentPluginPackage) private readonly packages: Repository<AgentPluginPackage>,
        @InjectRepository(AgentResourceBinding) private readonly bindings: Repository<AgentResourceBinding>,
        private readonly installer: PluginResourceInstallerService,
        private readonly connectors: AgentPluginConnectorService
    ) {}

    private async visible(manager?: EntityManager, packageName?: string) {
        const scope = agentPluginScope()
        const where = visibleAgentPluginScopes(scope)
        const packageRepository = manager?.getRepository(AgentPluginPackage) ?? this.packages
        const bindingRepository = manager?.getRepository(AgentResourceBinding) ?? this.bindings
        const packagesPromise = packageRepository.find({
            where: packageName
                ? where.map((item) => ({
                      ...item,
                      descriptor: Raw((alias) => `${alias} ->> 'name' = :packageName`, { packageName })
                  }))
                : where,
            order: { createdAt: 'DESC', id: 'ASC' }
        })
        const [packages, bindings] = await Promise.all([
            packagesPromise,
            packageName
                ? packagesPromise.then((packages) =>
                      packages.length
                          ? bindingRepository.find({
                                where: where.map((item) => ({
                                    ...item,
                                    definition: Raw((alias) => `${alias} ->> 'packageId' IN (:...packageIds)`, {
                                        packageIds: packages.map((pkg) => pkg.id)
                                    })
                                })),
                                order: { createdAt: 'DESC', id: 'ASC' }
                            })
                          : []
                  )
                : bindingRepository.find({ where, order: { createdAt: 'DESC', id: 'ASC' } })
        ])
        return { scope, packages, bindings }
    }

    /** Shared installation inventory: template discovery must not inherit ChatKit filtering. */
    pipelineTemplateInventory() {
        return this.visible()
    }

    async installedCatalog(workspaceId?: string, packageName?: string, contribution?: 'appConfig' | 'templates') {
        if (contribution && !packageName) {
            // Select the effective binding first. A disabled or newer version without a contribution
            // must still shadow older and tenant-wide versions of the same package.
            const current = await this.catalogInventory(workspaceId)
            const ids = current.flatMap(({ binding, pkg }) => (binding.enabled && pkg ? [pkg.id] : []))
            const details = await readInstalledPluginDetails(this.packages, agentPluginScope(), ids, contribution)
            const byId = new Map(details.map((pkg) => [pkg.id, pkg]))
            return current.flatMap(({ binding, pkg }) => {
                const detail = pkg && byId.get(pkg.id)
                return detail ? [{ binding, pkg: detail }] : []
            })
        }
        const { scope, packages, bindings } = await this.visible(undefined, packageName)
        return installedPluginBindings(packages, bindings, scope, workspaceId).map((binding) => {
            const definition = binding.definition
            return {
                binding,
                pkg: packages.find((pkg) => definition.kind === 'agent_plugin' && pkg.id === definition.packageId)!
            }
        })
    }

    /** Browse metadata retains every version for precedence without loading template snapshots or images. */
    async catalogInventory(workspaceId?: string) {
        const scope = agentPluginScope()
        const [packages, bindings] = await Promise.all([
            readInstalledPluginInventory(this.packages, scope),
            this.bindings.find({ where: visibleAgentPluginScopes(scope), order: { createdAt: 'DESC', id: 'ASC' } })
        ])
        const byId = new Map(packages.map((pkg) => [pkg.id, pkg]))
        return installedPluginBindings(packages, bindings, scope, workspaceId).map((binding) => ({
            binding,
            pkg: binding.definition.kind === 'agent_plugin' ? byId.get(binding.definition.packageId)! : undefined
        }))
    }

    projectCatalog(read: ProjectPluginRead) {
        return read.load(this.packages, this.bindings)
    }

    catalogPackages(ids: string[]) {
        return readInstalledPluginDetails(this.packages, agentPluginScope(), ids)
    }

    /** Read descriptors only for the requested versions, including still-valid pinned installations. */
    async selectedCatalog(references: RuntimeResourceReference[], workspaceId: string) {
        const scope = agentPluginScope()
        const [packages, bindings] = await Promise.all([
            readInstalledPluginInventory(this.packages, scope),
            this.bindings.find({ where: visibleAgentPluginScopes(scope), order: { createdAt: 'DESC', id: 'ASC' } })
        ])
        const current = installedPluginBindings(packages, bindings, scope, workspaceId)
        const imported = packages.map((pkg) => importedPluginBinding(pkg))
        const candidates = references
            .flatMap((reference) => {
                const matches = (binding: AgentResourceBinding) =>
                    binding.id === reference.bindingId && binding.version === reference.version
                // Persisted configuration, including a disable, takes precedence over synthetic imports.
                const binding = bindings.find(matches) ?? imported.find(matches)
                return binding?.enabled && binding.definition.kind === 'agent_plugin' ? [binding] : []
            })
            .filter((binding) => {
                const definition = binding.definition
                if (definition.kind !== 'agent_plugin') return false
                const pkg = packages.find((item) => item.id === definition.packageId)
                return (
                    pkg &&
                    current.some((item) => {
                        const currentDefinition = item.definition
                        return (
                            item.enabled &&
                            currentDefinition.kind === 'agent_plugin' &&
                            packages.some(
                                (candidate) =>
                                    candidate.id === currentDefinition.packageId &&
                                    candidate.descriptor.name === pkg.descriptor.name
                            )
                        )
                    })
                )
            })
        const details = new Map(
            (
                await this.catalogPackages(
                    candidates.flatMap((binding) =>
                        binding.definition.kind === 'agent_plugin' ? [binding.definition.packageId] : []
                    )
                )
            ).map((pkg) => [pkg.id, pkg])
        )
        return candidates.flatMap((binding) => {
            const pkg =
                binding.definition.kind === 'agent_plugin' ? details.get(binding.definition.packageId) : undefined
            return pkg ? [{ binding, pkg }] : []
        })
    }

    catalogConnectorReferences(
        entries: Array<{
            pkg: AgentPluginPackage
            binding: Pick<AgentResourceBinding, 'definition' | 'installations'>
        }>,
        assistant: Pick<IXpert, 'id' | 'workspaceId'>
    ) {
        return this.connectors.runtimeBindingsBatch(
            entries.map(({ pkg, binding }) => ({
                pkg,
                requirements:
                    binding.definition.kind === 'agent_plugin'
                        ? (binding.definition.connectorServers ?? pkg.descriptor.extension?.connectors ?? {})
                        : {},
                previous: binding.installations[assistant.workspaceId]?.connectors
            })),
            assistant.id
        )
    }

    /** Backfill only an already scope-authorized, digest-verified immutable package. */
    async saveTemplateCatalog(
        pkg: AgentPluginPackage,
        templateCatalog: NonNullable<AgentPluginPackage['descriptor']['templateCatalog']>
    ) {
        await this.packages
            .createQueryBuilder()
            .update()
            .set({ descriptor: () => ':descriptor' })
            .setParameter('descriptor', JSON.stringify({ ...pkg.descriptor, templateCatalog }))
            .where({
                id: pkg.id,
                digest: pkg.digest,
                ...agentPluginScopeWhere({ tenantId: pkg.tenantId, organizationId: pkg.organizationId ?? null })
            })
            .execute()
    }

    /** Resolve only visible, enabled packages; an explicit digest never follows a newer import. */
    async templatePackage(name: string, digest?: string, workspaceId?: string) {
        const { scope, packages, bindings } = await this.visible()
        const current = installedPluginBindings(packages, bindings, scope, workspaceId).find((binding) => {
            const definition = binding.definition
            return (
                definition.kind === 'agent_plugin' &&
                packages.some((pkg) => pkg.id === definition.packageId && pkg.descriptor.name === name)
            )
        })
        if (!current?.enabled || current.definition.kind !== 'agent_plugin') return null
        const packageId = current.definition.packageId
        const active = packages.find((pkg) => pkg.id === packageId)!
        if (!digest || digest === active.digest) return { pkg: active, binding: current }
        const pinned = packages.find(
            (pkg) =>
                pkg.descriptor.name === name &&
                pkg.digest === digest &&
                (pkg.organizationId ?? null) === (active.organizationId ?? null)
        )
        const binding = pinned && importedPluginBinding(pinned)
        return binding ? this.reference({ bindingId: binding.id, version: binding.version }, workspaceId) : null
    }

    async catalog(language?: string): Promise<{ items: InstalledAgentPlugin[] }> {
        const { scope, packages, bindings } = await this.visible()
        return {
            items: installedPluginBindings(packages, bindings, scope, undefined, language).map((binding) => {
                const definition = binding.definition
                const pkg = packages.find(
                    (item) => definition.kind === 'agent_plugin' && item.id === definition.packageId
                )!
                const descriptor = pkg.descriptor
                return {
                    id: pkg.id,
                    name: binding.title,
                    description: binding.description,
                    icon: descriptor.extension?.interface?.icon,
                    version: descriptor.version || pkg.digest.slice(0, 8),
                    scope: pkg.organizationId ? 'organization' : 'tenant',
                    status: !binding.enabled
                        ? 'disabled'
                        : this.missingExperts(pkg, binding)
                          ? 'configuration_required'
                          : 'available',
                    components: [
                        ...(descriptor.pipelineTemplates ?? []).map(({ declaration }) => ({
                            kind: 'pipeline_template' as const,
                            name: declaration.key
                        })),
                        ...(descriptor.appConfig ? [{ kind: 'application' as const, name: descriptor.name }] : []),
                        ...(descriptor.extension?.projectTypes ?? []).map(({ key }) => ({
                            kind: 'project_type' as const,
                            name: key
                        })),
                        ...(descriptor.projectApps ?? []).map(({ declaration }) => ({
                            kind: 'project_app' as const,
                            name: declaration.key
                        })),
                        ...(descriptor.templates ?? []).map(({ key }) => ({
                            kind: 'assistant_template' as const,
                            name: key
                        })),
                        ...descriptor.skills.map(({ key }) => ({ kind: 'skill' as const, name: key })),
                        ...descriptor.servers.map(({ key }) => ({ kind: 'mcp' as const, name: key })),
                        ...(descriptor.extension?.middlewares ?? []).map(({ key }) => ({
                            kind: 'middleware' as const,
                            name: key
                        })),
                        ...(descriptor.extension?.experts ?? []).map(({ reference }) => ({
                            kind: 'external_xpert' as const,
                            name: reference
                        }))
                    ],
                    expertReferences: (descriptor.extension?.experts ?? []).map(({ reference }) => reference)
                }
            })
        }
    }

    missingExperts(pkg: AgentPluginPackage, binding: Pick<AgentResourceBinding, 'definition' | 'expertVersions'>) {
        const definition = binding.definition
        return (
            definition.kind === 'agent_plugin' &&
            (pkg.descriptor.extension?.experts ?? []).some(
                ({ reference }) =>
                    !definition.experts[reference] || !binding.expertVersions?.[definition.experts[reference]]
            )
        )
    }

    async reference(reference: RuntimeResourceReference, workspaceId?: string, manager?: EntityManager) {
        const { scope, packages, bindings } = await this.visible(manager)
        const binding =
            bindings.find((item) => item.id === reference.bindingId && item.version === reference.version) ??
            packages
                .map((pkg) => importedPluginBinding(pkg))
                .find((item) => item.id === reference.bindingId && item.version === reference.version)
        if (!binding || !binding.enabled || binding.definition.kind !== 'agent_plugin') return null
        const packageId = binding.definition.packageId
        const pkg = packages.find((item) => item.id === packageId)
        if (!pkg) return null
        // A scope-level disable revokes old selections as well; an upgrade alone never rewrites them.
        const current = installedPluginBindings(packages, bindings, scope, workspaceId).find((item) => {
            const definition = item.definition
            return (
                definition.kind === 'agent_plugin' &&
                packages.some(
                    (candidate) =>
                        candidate.id === definition.packageId && candidate.descriptor.name === pkg.descriptor.name
                )
            )
        })
        if (!current?.enabled) return null
        return { binding, pkg }
    }

    async package(binding: Pick<AgentResourceBinding, 'id' | 'version'>, workspaceId?: string) {
        const result = await this.reference({ bindingId: binding.id, version: binding.version }, workspaceId)
        if (!result) throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
        return result.pkg
    }

    /** Reserve a selected package version before persisting its consumer; cleanup must see this reference. */
    async retainReference(reference: RuntimeResourceReference) {
        await this.bindings.manager.transaction(async (manager) => {
            await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`agent-plugin:${reference.bindingId}`])
            const resolved = await this.reference(reference, undefined, manager)
            if (!resolved) throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
            await manager.save(
                AgentResourceBinding,
                this.bindings.create({ ...resolved.binding, cleanupEligible: false })
            )
        })
    }

    async connectorReferences(
        pkg: AgentPluginPackage,
        binding: Pick<AgentResourceBinding, 'definition' | 'installations'>,
        assistant: Pick<IXpert, 'id' | 'workspaceId'>
    ) {
        if (binding.definition.kind !== 'agent_plugin') return {}
        return this.connectors.runtimeBindings(
            pkg,
            assistant.id,
            binding.definition.connectorServers ?? pkg.descriptor.extension?.connectors ?? {},
            binding.installations[assistant.workspaceId]?.connectors
        )
    }

    /** Persist ownership for template-selected MCP resources so the same runtime credential
     * authority validates them. This never grants an account or installs unselected components. */
    async registerTemplateMcp(
        reference: RuntimeResourceReference,
        workspaceId: string,
        toolsets: string[],
        connectors: NonNullable<AgentResourceBinding['installations'][string]['connectors']>
    ) {
        await this.bindings.manager.transaction(async (manager) => {
            await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`agent-plugin:${reference.bindingId}`])
            const resolved = await this.reference(reference, workspaceId, manager)
            if (!resolved) throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
            const binding = resolved.binding
            const previous = binding.installations[workspaceId] ?? { skills: [], toolsets: [] }
            binding.installations = {
                ...binding.installations,
                [workspaceId]: {
                    ...previous,
                    toolsets: [...new Set([...previous.toolsets, ...toolsets])],
                    connectors: { ...previous.connectors, ...connectors }
                }
            }
            await manager.save(AgentResourceBinding, this.bindings.create(binding))
        })
    }

    /** Caller has authorized the published Assistant; no authoring permission is implied or granted. */
    async prepare(reference: RuntimeResourceReference, assistant: IXpert) {
        const scope = agentPluginScope()
        if (
            !scope.organizationId ||
            (assistant.organizationId && assistant.organizationId !== scope.organizationId) ||
            (assistant.tenantId && assistant.tenantId !== scope.tenantId) ||
            !assistant.workspaceId
        )
            throw new ForbiddenException(t('server-ai:Error.AgentResourceScopeMismatch'))
        return this.bindings.manager.transaction(async (manager) => {
            // Serialize all workspace projections of this reference to preserve the JSON installation map.
            await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`agent-plugin:${reference.bindingId}`])
            const resolved = await this.reference(reference, assistant.workspaceId, manager)
            if (!resolved) throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
            const { binding, pkg } = resolved
            const definition = binding.definition
            if (definition.kind !== 'agent_plugin')
                throw new ForbiddenException(t('server-ai:Error.AgentResourceUnavailable'))
            if (this.missingExperts(pkg, binding))
                throw new BadRequestException(t('server-ai:Error.AgentResourceConfigurationRequired'))
            if (definition.oauthServers?.length)
                throw new BadRequestException(t('server-ai:Error.ConnectorWorkspaceConnectionRequired'))
            const requirements = definition.connectorServers ?? pkg.descriptor.extension?.connectors ?? {}
            const connectors = await this.connectorReferences(pkg, binding, assistant)
            if (Object.keys(requirements).some((key) => !connectors[key]))
                throw new BadRequestException(t('server-ai:Error.AgentPluginConnectorConfiguration'))
            const existing = binding.installations[assistant.workspaceId]
            if (
                existing &&
                Object.keys(requirements).every(
                    (key) => existing.connectors?.[key]?.bindingId === connectors[key]?.bindingId
                )
            )
                return { binding, pkg, installation: existing }
            const installation: AgentResourceBinding['installations'][string] = { skills: [], toolsets: [], connectors }
            for (const component of pluginRuntimeComponents(pkg, binding.version)) {
                const installed = await this.installer.installRuntimeComponent(component, assistant.workspaceId, null)
                if (!installed.runtimeId) throw new BadRequestException(t('server-ai:Error.AgentResourceInstallFailed'))
                if (component.component.componentType === PLUGIN_COMPONENT_TYPE.SKILL) {
                    await this.packages.manager
                        .getRepository(SkillPackage)
                        .update({ ...scope, id: installed.runtimeId }, { runtimeResourceOnly: true })
                    installation.skills.push(installed.runtimeId)
                } else {
                    const server = pkg.descriptor.servers.find((item) => item.key === component.component.componentKey)!
                    const repository = this.packages.manager.getRepository(XpertToolset)
                    const toolset = await repository.findOneByOrFail({ ...scope, id: installed.runtimeId })
                    toolset.schema = JSON.stringify(
                        portableMcpSchema(
                            server,
                            false,
                            connectorMcpAuth(connectors[server.key], requirements[server.key])
                        )
                    )
                    toolset.options = { ...toolset.options, needSandbox: false, pluginManaged: false }
                    await repository.save(toolset)
                    installation.toolsets.push(installed.runtimeId)
                }
            }
            const stored = await manager.findOneBy(AgentResourceBinding, {
                ...agentPluginScopeWhere({ tenantId: pkg.tenantId, organizationId: pkg.organizationId ?? null }),
                id: binding.id
            })
            binding.installations = { ...binding.installations, [assistant.workspaceId]: installation }
            if (stored)
                await manager.update(AgentResourceBinding, { id: binding.id }, { installations: binding.installations })
            else await manager.save(AgentResourceBinding, this.bindings.create(binding))
            return { binding, pkg, installation }
        })
    }
}

export function pluginRuntimeComponents(pkg: AgentPluginPackage, version: string): RuntimeComponent[] {
    return [
        ...pkg.descriptor.skills.map((skill) => ({
            componentType: PLUGIN_COMPONENT_TYPE.SKILL,
            componentKey: skill.key,
            sourcePath: skill.path,
            config: { path: skill.path },
            metadata: { name: skill.key },
            definitionHash: pkg.digest
        })),
        ...pkg.descriptor.servers.map((server) => ({
            componentType: PLUGIN_COMPONENT_TYPE.MCP_SERVER,
            componentKey: server.key,
            sourcePath: 'mcp.json',
            config: { ...server.config, type: 'http' },
            metadata: { serverName: server.key },
            definitionHash: pkg.digest
        }))
    ].map((component) => ({
        pluginName: `agent-plugin-${pkg.id}-${version.slice(0, 12)}`,
        pluginVersion: pkg.digest,
        rootDir: pkg.rootPath,
        component
    }))
}
