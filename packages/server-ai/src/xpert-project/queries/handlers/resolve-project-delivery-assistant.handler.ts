// Take the Project lock before domain locks, then reload the task. Cancellation and
// round replacement share this lock, so a stale Assistant cannot commit new evidence.
import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineOperationEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineNodeEntity
} from '../../pipeline/persistence/pipeline.entity'
import { pipelineAssistantIntentSchema } from '../../pipeline/runtime/pipeline-assistant-intent.schema'
import { lockManagedProject } from '../../pipeline/runtime/pipeline-transaction'
import { projectDeliveryError } from '../../pipeline/runtime/project-delivery.errors'
import { ResolveProjectDeliveryAssistantQuery } from '../resolve-project-delivery-assistant.query'

@QueryHandler(ResolveProjectDeliveryAssistantQuery)
export class ResolveProjectDeliveryAssistantHandler implements IQueryHandler<ResolveProjectDeliveryAssistantQuery> {
    constructor(private readonly access: ProjectAccessRuntimeService) {}

    async execute({ context, invocation, manager }: ResolveProjectDeliveryAssistantQuery) {
        const denied = () => projectDeliveryError('project_delivery_work_inactive')
        if (
            context.actor.tenantId !== RequestContext.currentTenantId() ||
            context.actor.organizationId !== RequestContext.getOrganizationId() ||
            context.actor.userId !== RequestContext.currentUserId() ||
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
        const where = projectionScope(context)
        const [instance, run, round, node] = await Promise.all([
            manager.findOneBy(ProjectPipelineInstanceEntity, { ...where, id: operation.instanceId }),
            manager.findOneBy(ProjectPipelineRunEntity, { ...where, id: operation.runId }),
            manager.findOneBy(ProjectPipelineRoundEntity, { ...where, id: operation.roundId }),
            manager.findOneBy(ProjectPipelineNodeEntity, { ...where, id: operation.nodeInstanceId })
        ])
        const work = operation.context.work,
            actor = operation.context.actor
        if (
            operation.kind !== 'operation' ||
            operation.cancelRequestedAt ||
            !['dispatching', 'pending', 'unknown'].includes(operation.state) ||
            actor.tenantId !== context.actor.tenantId ||
            actor.organizationId !== context.actor.organizationId ||
            actor.userId !== context.actor.userId ||
            operation.context.projectId !== context.projectId ||
            work.operationId !== operation.id ||
            work.instanceId !== operation.instanceId ||
            work.runId !== operation.runId ||
            work.roundId !== operation.roundId ||
            work.nodeInstanceId !== operation.nodeInstanceId ||
            !instance ||
            instance.currentRunId !== operation.runId ||
            instance.currentRoundId !== operation.roundId ||
            !run ||
            run.instanceId !== instance.id ||
            !['active', 'pending', 'waiting'].includes(run.state) ||
            !round ||
            round.runId !== run.id ||
            round.state !== 'active' ||
            round.generation !== work.generation ||
            round.inputDigest !== work.inputDigest ||
            !node ||
            node.roundId !== round.id ||
            node.disposition !== 'active' ||
            node.projection.state.freshness !== 'current'
        )
            throw denied()
        return { handlerRef: operation.handlerRef, context: operation.context }
    }
}
