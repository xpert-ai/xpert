import type { EntityManager } from 'typeorm'
import { AgentPluginPackage } from '../persistence/agent-plugin.entity'
import { agentPluginScopeWhere, type AgentPluginScope } from '../shared/agent-plugin-scope'
import type { PortablePlugin } from '../packages/agent-plugin-parser'
import { publicationError } from '../publication/publication-error'

/** Called under the package-scope lock for every import source, before any template can be selected. */
export async function assertPipelineTemplateVersions(
    manager: EntityManager,
    scope: AgentPluginScope,
    descriptor: PortablePlugin
) {
    if (!descriptor.pipelineTemplates?.length) return
    const previous = await manager
        .getRepository(AgentPluginPackage)
        .createQueryBuilder('pipeline_package')
        .where(agentPluginScopeWhere(scope))
        .andWhere("pipeline_package.descriptor->>'name' = :pipelinePackageName", {
            pipelinePackageName: descriptor.name
        })
        .getMany()
    for (const candidate of descriptor.pipelineTemplates) {
        for (const pkg of previous) {
            const old = pkg.descriptor.pipelineTemplates?.find(
                ({ declaration }) =>
                    declaration.key === candidate.declaration.key &&
                    declaration.version === candidate.declaration.version
            )
            if (old && old.contentDigest !== candidate.contentDigest)
                throw publicationError('PIPELINE_TEMPLATE_VERSION_IMMUTABLE')
        }
    }
}
