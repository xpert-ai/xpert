// Invariants: facts and both delivery intents commit with the transition under the Project lock.
// Repeated observations never create another consumer identity or reset a notification's read state.
import type { EntityManager } from 'typeorm'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import type { ProjectPipelineLifecycleEvent } from '@xpert-ai/contracts'
import {
    ProjectPipelineAttentionEntity,
    ProjectPipelineDefinitionEntity,
    ProjectPipelineEventEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { managedAudit } from '../runtime/pipeline-transaction'
import { pipelineIdentity } from '../persistence/pipeline-identity'
import { pipelineOriginSchema } from './pipeline-origin'
import { PipelineEventDelivery } from '../persistence/pipeline.entity'
import { pipelineOutputIndex } from './pipeline-output-index'
import { UserNotificationEntity } from '../../../user-notification/notification.entities'
import { enqueueNotification } from '../../../user-notification/notification.outbox'

type Audit = Pick<ProjectPipelineEventEntity, 'id' | 'instanceId' | 'revision' | 'type' | 'payload'>
type Condition = Pick<
    ProjectPipelineLifecycleEvent,
    'kind' | 'condition' | 'outcome' | 'operationId' | 'nodeInstanceId' | 'attempt' | 'errorCode' | 'attentionRefs'
> & { identity: string[] }

export async function writePipelineAudit(manager: EntityManager, context: ProjectPipelineContext, audit: Audit) {
    if (!manager.queryRunner?.isTransactionActive) throw new Error('PIPELINE_EVENT_REQUIRES_TRANSACTION')
    const scope = projectionScope(context)
    const round = await manager.findOneByOrFail(ProjectPipelineRoundEntity, { ...scope, id: audit.payload.roundId })
    const run = await manager.findOneByOrFail(ProjectPipelineRunEntity, { ...scope, id: round.runId })
    const conditions: Condition[] = []
    // Invalid routing metadata must not roll back the pipeline or establish a recipient.
    const parsed = pipelineOriginSchema.safeParse(run.origin)
    const origin = parsed.success ? parsed.data : null
    if (origin) {
        if (audit.type === 'model.admission_denied')
            conditions.push({
                kind: 'pipeline.error',
                condition: 'blocked',
                errorCode: 'MODEL_BUDGET_EXCEEDED',
                operationId: audit.payload.operationId,
                attentionRefs: [],
                identity: ['model-admission', audit.payload.operationId, String(audit.revision)]
            })
        if (audit.type === 'operation.observed' && audit.payload.operationId) {
            const operation = await manager.findOneByOrFail(ProjectPipelineOperationEntity, {
                ...scope,
                id: audit.payload.operationId
            })
            const receipt = operation.receipt
            const condition =
                operation.state === 'unknown'
                    ? 'unknown'
                    : ['failed', 'rejected'].includes(operation.state)
                      ? 'failed'
                      : receipt?.status === 'pending' && receipt.code
                        ? 'blocked'
                        : null
            if (condition && operation.context.work.generation === round.generation) {
                const errorCode = receipt && 'code' in receipt ? receipt.code?.slice(0, 200) : undefined
                conditions.push({
                    kind: 'pipeline.error',
                    condition,
                    errorCode,
                    nodeInstanceId: operation.nodeInstanceId,
                    operationId: operation.id,
                    attempt: operation.attempt,
                    attentionRefs: [],
                    identity: ['operation', operation.id, condition, errorCode ?? '']
                })
            }
        }
        if (audit.type === 'round.advanced' || audit.type === 'model.admission_denied') {
            const attentions = await manager.find(ProjectPipelineAttentionEntity, {
                where: { ...scope, roundId: round.id, state: 'open', generation: round.generation }
            })
            for (const attention of attentions) {
                if (attention.kind === 'human') continue
                // A failed/unknown operation already reports the cause; its derived blocked node is not a second alert.
                const operation = await manager.findOne(ProjectPipelineOperationEntity, {
                    where: { ...scope, nodeInstanceId: attention.nodeInstanceId },
                    order: { attempt: 'DESC' }
                })
                if (operation && ['failed', 'rejected', 'unknown'].includes(operation.state)) continue
                conditions.push({
                    kind: 'pipeline.error',
                    condition: attention.kind,
                    errorCode: attention.reasonCode?.slice(0, 200),
                    nodeInstanceId: attention.nodeInstanceId,
                    attentionRefs: [attention.id],
                    identity: ['attention', attention.id, String(attention.revision)]
                })
            }
        }
        if (
            audit.type === 'run.cancelled' ||
            (audit.type === 'round.advanced' && ['completed', 'awaiting_new_subject'].includes(round.state))
        ) {
            let outcome = run.state === 'cancelled' ? 'cancelled' : undefined
            if (!outcome) {
                const definition = await manager.findOneByOrFail(ProjectPipelineDefinitionEntity, {
                    ...scope,
                    id: run.definitionId
                })
                const nodes = await manager.find(ProjectPipelineNodeEntity, { where: { ...scope, roundId: round.id } })
                if (definition.definition.executionAuthority === 'platform') {
                    const terminal = definition.definition.nodes.find(
                        (spec) =>
                            spec.kind === 'terminal' &&
                            nodes.some(
                                (node) =>
                                    node.nodeKey === spec.key &&
                                    node.projection.state.lifecycle === 'completed' &&
                                    node.projection.state.applicability === 'selected'
                            )
                    )
                    if (terminal?.kind === 'terminal') outcome = terminal.outcome
                }
            }
            conditions.push({ kind: 'pipeline.ended', outcome, attentionRefs: [], identity: ['ended', round.state] })
        }
    }
    const events: ProjectPipelineLifecycleEvent[] = []
    for (const { identity, ...condition } of conditions) {
        const eventId = pipelineIdentity(context, 'lifecycle', run.id, round.id, String(round.generation), ...identity)
        const exists = await manager
            .getRepository(ProjectPipelineEventEntity)
            .createQueryBuilder('event')
            .where('event."instanceId" = :instanceId', { instanceId: audit.instanceId })
            .andWhere('event.payload @> :fact::jsonb', { fact: JSON.stringify({ lifecycleEvents: [{ eventId }] }) })
            .getExists()
        if (exists) continue
        const outputs = await pipelineOutputIndex(manager, context, round)
        events.push({
            ...condition,
            version: 1,
            eventId,
            occurredAt: new Date().toISOString(),
            instanceRevision: audit.revision,
            projectId: context.projectId,
            instanceId: audit.instanceId,
            runId: run.id,
            roundId: round.id,
            generation: round.generation,
            inputDigest: round.inputDigest,
            runState: run.state,
            roundState: round.state,
            runTerminal: ['completed', 'failed', 'cancelled', 'superseded'].includes(run.state),
            outputRefs: outputs.slice(0, 20),
            moreOutputs: outputs.length > 20
        })
    }
    await manager.insert(ProjectPipelineEventEntity, {
        ...managedAudit(context),
        ...audit,
        payload: { ...audit.payload, ...(events.length ? { lifecycleEvents: events } : {}) }
    })
    if (!events.length || !origin) return
    for (const event of events) {
        if (origin.assistant)
            await manager.insert(PipelineEventDelivery, {
                ...managedAudit(context),
                id: event.eventId,
                auditId: audit.id,
                eventId: event.eventId,
                runId: run.id,
                executionId: pipelineIdentity(context, 'event-consumer', event.eventId),
                state: 'pending',
                nextAttemptAt: new Date()
            })
        // User delivery is independent of the model. Existing outbox only broadcasts committed notifications.
        await manager
            .getRepository(UserNotificationEntity)
            .createQueryBuilder()
            .insert()
            .values({
                id: pipelineIdentity(context, 'event-notification', event.eventId),
                tenantId: context.actor.tenantId,
                userId: origin.userId,
                eventKey: `pipeline:${event.eventId}`,
                kind: 'pipeline.event',
                source: {
                    type: 'project_pipeline',
                    projectId: context.projectId,
                    auditId: audit.id,
                    eventId: event.eventId
                },
                readAt: null,
                actionState: null
            })
            .orIgnore()
            .execute()
        await enqueueNotification(manager, context.actor.tenantId, origin.userId, `pipeline:${event.eventId}`, {
            type: 'changed'
        })
    }
}
