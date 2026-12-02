// Take the Project lock before domain locks, then reload the task. Cancellation and
// round replacement share this lock, so a stale Assistant cannot commit new evidence.
import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineOperationEntity } from '../../pipeline/persistence/pipeline.entity'
import { assertDeliveryActor, readActiveDeliveryWork } from '../../pipeline/runtime/active-delivery-work'
import { pipelineAssistantIntentSchema } from '../../pipeline/runtime/pipeline-assistant-intent.schema'
import { lockManagedProject } from '../../pipeline/runtime/pipeline-transaction'
import { projectDeliveryError } from '../../pipeline/runtime/project-delivery.errors'
import { ResolveProjectDeliveryAssistantQuery } from '../resolve-project-delivery-assistant.query'

@QueryHandler(ResolveProjectDeliveryAssistantQuery)
export class ResolveProjectDeliveryAssistantHandler implements IQueryHandler<ResolveProjectDeliveryAssistantQuery> {
    constructor(private readonly access: ProjectAccessRuntimeService) {}

    async execute({ context, invocation, manager }: ResolveProjectDeliveryAssistantQuery) {
        const denied = () => projectDeliveryError('project_delivery_work_inactive')
        assertDeliveryActor(context)
        if (
            (invocation.tenantId && invocation.tenantId !== context.actor.tenantId) ||
            (invocation.organizationId && invocation.organizationId !== context.actor.organizationId) ||
            (invocation.userId && invocation.userId !== context.actor.userId)
        )
            throw denied()
        if (!invocation.conversationId) return null
        // Search in the actor's scope before filtering Project, so a wrong Project cannot bypass the fence.
        const find = () =>
            manager
                .getRepository(ProjectPipelineOperationEntity)
                .createQueryBuilder('operation')
                .addSelect('operation.assistantIntent')
                .where({ tenantId: context.actor.tenantId, organizationId: context.actor.organizationId })
                .andWhere(`operation."assistantIntent"->>'conversationId' = :conversationId`, {
                    conversationId: invocation.conversationId
                })
                .take(2)
                .getMany()
        const initial = await find()
        if (!initial.length) return null
        if (
            initial.length !== 1 ||
            invocation.projectId !== context.projectId ||
            initial[0].projectId !== context.projectId
        )
            throw denied()
        await this.access.assertEdit(context)
        await lockManagedProject(manager, context)
        const current = await find(),
            operation = current[0]
        if (current.length !== 1 || operation.id !== initial[0].id || operation.projectId !== context.projectId)
            throw denied()
        const parsed = pipelineAssistantIntentSchema.safeParse(operation.assistantIntent)
        if (
            !parsed.success ||
            parsed.data.xpertId !== invocation.xpertId ||
            parsed.data.conversationId !== invocation.conversationId ||
            (parsed.data.userId && parsed.data.userId !== context.actor.userId)
        )
            throw denied()
        return readActiveDeliveryWork(manager, context, operation)
    }
}
