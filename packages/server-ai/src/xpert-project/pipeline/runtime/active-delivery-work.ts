// Call while holding the Project cancellation lock in the caller's transaction.
// Assistant tools and platform operations share the same durable-work checks.
import type { EntityManager } from 'typeorm'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineOperationEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineNodeEntity
} from '../persistence/pipeline.entity'
import { projectDeliveryError } from './project-delivery.errors'

export function assertDeliveryActor(context: ProjectPipelineContext) {
    if (
        context.actor.tenantId !== RequestContext.currentTenantId() ||
        context.actor.organizationId !== RequestContext.getOrganizationId() ||
        context.actor.userId !== RequestContext.currentUserId()
    )
        throw projectDeliveryError('project_delivery_work_inactive')
}

export async function readActiveDeliveryWork(
    manager: EntityManager,
    context: ProjectPipelineContext,
    operation: ProjectPipelineOperationEntity
) {
    const denied = () => projectDeliveryError('project_delivery_work_inactive')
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
