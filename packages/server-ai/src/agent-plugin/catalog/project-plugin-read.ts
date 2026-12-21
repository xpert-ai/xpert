import { ForbiddenException } from '@nestjs/common'
import type { Repository } from 'typeorm'
import type { RuntimeResourceReference } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import type { AgentPluginPackage, AgentResourceBinding } from '../persistence/agent-plugin.entity'
import { agentPluginScope, visibleAgentPluginScopes, type AgentPluginScope } from '../shared/agent-plugin-scope'
import { importedPluginBinding, installedPluginBindings } from './installed-plugin-catalog'
import { readInstalledPluginInventory, readInstalledPluginDetails } from './installed-plugin-inventory'

/** One authenticated directory listing. Never shared with commands, execution or subsequent reads. */
export class ProjectPluginRead {
    private pending?: ReturnType<typeof loadDirectory>
    private readonly scope = agentPluginScope()
    private readonly userId = RequestContext.currentUserId()

    constructor(readonly includeVersions = false) {}

    load(packages: Repository<AgentPluginPackage>, bindings: Repository<AgentResourceBinding>) {
        const scope = agentPluginScope()
        if (
            scope.tenantId !== this.scope.tenantId ||
            scope.organizationId !== this.scope.organizationId ||
            RequestContext.currentUserId() !== this.userId
        )
            throw new ForbiddenException(t('server-ai:Error.AgentResourceScopeMismatch'))
        return (this.pending ??= loadDirectory(packages, bindings, scope, this.includeVersions))
    }
}

async function loadDirectory(
    packages: Repository<AgentPluginPackage>,
    bindings: Repository<AgentResourceBinding>,
    scope: AgentPluginScope,
    includeVersions: boolean
) {
    const [inventory, records] = await Promise.all([
        readInstalledPluginInventory(packages, scope),
        bindings.find({ where: visibleAgentPluginScopes(scope), order: { createdAt: 'DESC', id: 'ASC' } })
    ])
    const metadata = new Map(inventory.map((pkg) => [pkg.id, pkg]))
    // Resolve precedence before filtering. Even an empty or disabled upgrade shadows older versions.
    const effective = installedPluginBindings(inventory, records, scope)
    const active = new Map<string, AgentResourceBinding>()
    const enabled = new Map<string, string | null>()
    for (const binding of effective) {
        if (!binding.enabled || binding.definition.kind !== 'agent_plugin') continue
        const pkg = metadata.get(binding.definition.packageId)
        if (!pkg) continue
        active.set(pkg.id, binding)
        enabled.set(pkg.descriptor.name, pkg.organizationId ?? null)
    }
    const ids = includeVersions
        ? inventory
              .filter((pkg) => enabled.get(pkg.descriptor.name) === (pkg.organizationId ?? null))
              .map((pkg) => pkg.id)
        : [...active.keys()]
    const matchesInventory = (pkg: AgentPluginPackage) => {
        const info = metadata.get(pkg.id)
        return (
            info &&
            info.digest === pkg.digest &&
            info.descriptor.name === pkg.descriptor.name &&
            info.tenantId === pkg.tenantId &&
            (info.organizationId ?? null) === (pkg.organizationId ?? null)
        )
    }
    const details = (await readInstalledPluginDetails(packages, scope, ids, 'project')).filter(matchesInventory)
    let imported: AgentResourceBinding[] | undefined
    const byId = new Map(details.map((pkg) => [pkg.id, pkg]))
    const current = [...active].flatMap(([id, binding]) => {
        const pkg = byId.get(id)
        return pkg ? [{ binding, pkg }] : []
    })
    return {
        current,
        versions: { packages: details, bindings: records },
        async reference(reference: RuntimeResourceReference) {
            const matches = (binding: AgentResourceBinding) =>
                binding.id === reference.bindingId && binding.version === reference.version
            const binding =
                records.find(matches) ?? (imported ??= inventory.map((pkg) => importedPluginBinding(pkg))).find(matches)
            if (!binding?.enabled || binding.definition.kind !== 'agent_plugin') return null
            const info = metadata.get(binding.definition.packageId)
            if (!info || !enabled.has(info.descriptor.name)) return null
            // An exact retained version may predate the active one. Never substitute a newer package.
            const pkg =
                byId.get(info.id) ?? (await readInstalledPluginDetails(packages, scope, [info.id], 'project'))[0]
            if (!pkg || !matchesInventory(pkg)) return null
            return { binding, pkg }
        }
    }
}
