import { isProjectPipelineApplicable } from '@xpert-ai/contracts'
import type { ProjectHumanAccess, ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import type { Repository } from 'typeorm'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineBindingEntity,
    ProjectPipelineDefinitionEntity
} from '../../pipeline/persistence/pipeline.entity'
import { pipelineDigest } from '../../pipeline/persistence/pipeline-identity'

/** Keep discovery and start selection on the same applicability policy. */
export async function applicableDeliveryBindings(
    repository: Repository<ProjectPipelineBindingEntity>,
    context: ProjectPipelineContext,
    access: ProjectHumanAccess,
    resolverRef: string,
    bindingId?: string
) {
    const scope = projectionScope(context)
    const bindings = await repository.find({
        where: { ...scope, ...(bindingId ? { id: bindingId } : {}) },
        order: { createdAt: 'ASC', id: 'ASC' }
    })
    const matches: Array<{ id: string; title: string; digest: string; templateRef: string }> = []
    for (const binding of bindings) {
        const definition = await repository.manager.findOneByOrFail(ProjectPipelineDefinitionEntity, {
            ...scope,
            id: binding.definitionId
        })
        if (
            definition.definition.subjectResolverRef === resolverRef &&
            definition.definition.executionAuthority === 'platform' &&
            isProjectPipelineApplicable(definition.definition, access)
        )
            matches.push({
                id: binding.id,
                title: definition.definition.title,
                templateRef: binding.configuration.templateRef,
                digest: pipelineDigest([definition.digest, binding.configuration])
            })
    }
    return matches
}
