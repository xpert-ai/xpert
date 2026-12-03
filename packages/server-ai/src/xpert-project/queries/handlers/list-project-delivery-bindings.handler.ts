import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { ListProjectDeliveryBindingsQuery } from '../index'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineBindingEntity } from '../../pipeline/persistence/pipeline.entity'
import { applicableDeliveryBindings } from './delivery-binding-selection'

@QueryHandler(ListProjectDeliveryBindingsQuery)
export class ListProjectDeliveryBindingsHandler implements IQueryHandler<ListProjectDeliveryBindingsQuery> {
    constructor(
        @InjectRepository(ProjectPipelineBindingEntity)
        private readonly bindings: Repository<ProjectPipelineBindingEntity>,
        private readonly access: ProjectAccessRuntimeService
    ) {}

    async execute({ context, resolverRef }: ListProjectDeliveryBindingsQuery) {
        const access = await this.access.assertEdit(context)
        const matches = await applicableDeliveryBindings(this.bindings, context, access, resolverRef)
        return matches.map(({ id, title }) => ({ id, title }))
    }
}
