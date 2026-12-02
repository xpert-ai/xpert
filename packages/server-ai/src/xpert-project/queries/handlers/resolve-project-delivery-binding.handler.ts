import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { isProjectPipelineApplicable } from '@xpert-ai/contracts'
import { ResolveProjectDeliveryBindingQuery } from '../index'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineBindingEntity,
    ProjectPipelineDefinitionEntity
} from '../../pipeline/persistence/pipeline.entity'
import { pipelineDigest } from '../../pipeline/persistence/pipeline-identity'
import { assertPipelineCommandAuthority } from '../../pipeline/runtime/pipeline-command-authority'
import { projectDeliveryError } from '../../pipeline/runtime/project-delivery.errors'

@QueryHandler(ResolveProjectDeliveryBindingQuery)
export class ResolveProjectDeliveryBindingHandler implements IQueryHandler<ResolveProjectDeliveryBindingQuery> {
    constructor(
        @InjectRepository(ProjectPipelineBindingEntity)
        private readonly bindings: Repository<ProjectPipelineBindingEntity>,
        private readonly access: ProjectAccessRuntimeService
    ) {}
    async execute({ context, resolverRef, bindingId, preferredTemplateRef }: ResolveProjectDeliveryBindingQuery) {
        const access = await this.access.assertEdit(context)
        assertPipelineCommandAuthority()
        const scope = projectionScope(context)
        const bindings = await this.bindings.find({
            where: { ...scope, ...(bindingId ? { id: bindingId } : {}) },
            order: { createdAt: 'ASC', id: 'ASC' }
        })
        let matches: Array<{ id: string; digest: string; templateRef: string }> = []
        for (const binding of bindings) {
            const definition = await this.bindings.manager.findOneByOrFail(ProjectPipelineDefinitionEntity, {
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
                    templateRef: binding.configuration.templateRef,
                    digest: pipelineDigest([definition.digest, binding.configuration])
                })
        }
        if (!bindingId && preferredTemplateRef && matches.some((item) => item.templateRef === preferredTemplateRef))
            matches = matches.filter((item) => item.templateRef === preferredTemplateRef)
        if (!matches.length) throw projectDeliveryError('project_delivery_binding_required')
        // Duplicate equivalent configurations are harmless. Distinct configurations require a choice.
        if (new Set(matches.map((item) => item.digest)).size !== 1)
            throw projectDeliveryError('project_delivery_binding_ambiguous')
        return { id: matches[0].id, templateRef: matches[0].templateRef }
    }
}
