import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { ProjectPipelineOperationEntity } from '../../pipeline/persistence/pipeline.entity'
import { pipelineDigest } from '../../pipeline/persistence/pipeline-identity'
import { lockManagedProject } from '../../pipeline/runtime/pipeline-transaction'
import { assertDeliveryActor, readActiveDeliveryWork } from '../../pipeline/runtime/active-delivery-work'
import { projectDeliveryError } from '../../pipeline/runtime/project-delivery.errors'
import { ResolveProjectDeliveryWorkQuery } from '../resolve-project-delivery-work.query'

@QueryHandler(ResolveProjectDeliveryWorkQuery)
export class ResolveProjectDeliveryWorkHandler implements IQueryHandler<ResolveProjectDeliveryWorkQuery> {
    constructor(private readonly access: ProjectAccessRuntimeService) {}
    async execute({ context, manager }: ResolveProjectDeliveryWorkQuery) {
        assertDeliveryActor(context)
        await this.access.assertEdit(context)
        await lockManagedProject(manager, context)
        const operation = await manager.findOneBy(ProjectPipelineOperationEntity, {
            ...projectionScope(context),
            id: context.work.operationId
        })
        if (!operation || pipelineDigest(operation.context.work) !== pipelineDigest(context.work))
            throw projectDeliveryError('project_delivery_work_inactive')
        return readActiveDeliveryWork(manager, context, operation)
    }
}
