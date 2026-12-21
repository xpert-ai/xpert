import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { importedPluginBinding } from '../../../catalog/installed-plugin-catalog'
import { AgentPluginInstallationsService } from '../../../installations/agent-plugin-installations.service'
import type { InstalledPipelineTemplate } from '../../template-contribution'
import { AgentPipelineTemplateResources } from '../../template-resources.service'
import { ListAgentPipelineTemplatesQuery } from '../list-pipeline-templates.query'

@QueryHandler(ListAgentPipelineTemplatesQuery)
export class ListAgentPipelineTemplatesHandler implements IQueryHandler<ListAgentPipelineTemplatesQuery> {
    constructor(
        private readonly resources: AgentPipelineTemplateResources,
        private readonly installations: AgentPluginInstallationsService
    ) {}
    async execute(query: ListAgentPipelineTemplatesQuery): Promise<InstalledPipelineTemplate[]> {
        if (query.reference) return [await this.resources.resolve(query.reference, undefined, query.read)]
        const directory = query.read && (await this.installations.projectCatalog(query.read))
        const current = directory?.current ?? (await this.installations.installedCatalog())
        const entries = [...current]
        if (query.includeVersions) {
            const { packages, bindings } = directory?.versions ?? (await this.installations.pipelineTemplateInventory())
            for (const pkg of packages) {
                if (
                    !pkg.descriptor.pipelineTemplates?.length ||
                    (!directory &&
                        !current.some(
                            (c) =>
                                c.binding.enabled &&
                                c.pkg.descriptor.name === pkg.descriptor.name &&
                                (c.pkg.organizationId ?? null) === (pkg.organizationId ?? null)
                        ))
                )
                    continue
                const binding =
                    bindings.find((b) => b.definition.kind === 'agent_plugin' && b.definition.packageId === pkg.id) ??
                    importedPluginBinding(pkg)
                if (binding.enabled && !entries.some((entry) => entry.binding.id === binding.id))
                    entries.push({ binding, pkg })
            }
        }
        return entries.flatMap(({ binding, pkg }) =>
            binding.enabled
                ? (pkg.descriptor.pipelineTemplates ?? []).map((template) => ({
                      packageName: pkg.descriptor.name,
                      template,
                      reference: {
                          kind: 'pipeline_template' as const,
                          bindingId: binding.id,
                          version: binding.version,
                          digest: pkg.digest,
                          key: template.declaration.key,
                          contentDigest: template.contentDigest
                      }
                  }))
                : []
        )
    }
}
