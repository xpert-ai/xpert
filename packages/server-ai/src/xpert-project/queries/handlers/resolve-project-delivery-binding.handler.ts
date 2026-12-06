import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { ResolveProjectDeliveryBindingQuery } from '../index'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineBindingEntity } from '../../pipeline/persistence/pipeline.entity'
import { lockManagedProject } from '../../pipeline/runtime/pipeline-transaction'
import { applicableDeliveryBindings } from './delivery-binding-selection'
import { assertPipelineCommandAuthority } from '../../pipeline/runtime/pipeline-command-authority'
import { projectDeliveryError } from '../../pipeline/runtime/project-delivery.errors'

@QueryHandler(ResolveProjectDeliveryBindingQuery)
export class ResolveProjectDeliveryBindingHandler implements IQueryHandler<ResolveProjectDeliveryBindingQuery> {
    constructor(
        @InjectRepository(ProjectPipelineBindingEntity)
        private readonly bindings: Repository<ProjectPipelineBindingEntity>,
        private readonly access: ProjectAccessRuntimeService
    ) {}
    async execute({
        context,
        resolverRef,
        bindingId,
        preferredTemplateRef,
        manager
    }: ResolveProjectDeliveryBindingQuery) {
        let access = await this.access.assertEdit(context)
        assertPipelineCommandAuthority()
        if (manager) {
            await lockManagedProject(manager, context)
            access = await this.access.assertEdit(context)
        }
        let matches = await applicableDeliveryBindings(
            manager ? manager.getRepository(ProjectPipelineBindingEntity) : this.bindings,
            context,
            access,
            resolverRef,
            bindingId
        )
        if (!bindingId && preferredTemplateRef && matches.some((item) => item.templateRef === preferredTemplateRef))
            matches = matches.filter((item) => item.templateRef === preferredTemplateRef)
        if (!matches.length) throw projectDeliveryError('project_delivery_binding_required')
        // Duplicate equivalent configurations are harmless. Distinct configurations require a choice.
        if (new Set(matches.map((item) => item.digest)).size !== 1)
            throw projectDeliveryError('project_delivery_binding_ambiguous')
        return { id: matches[0].id, templateRef: matches[0].templateRef }
    }
}
