import { PipelineConditionReader } from '../../pipeline/events/pipeline-condition-reader'
import { QueryHandler, IQueryHandler } from '@nestjs/cqrs'
import { DataSource, JsonContains } from 'typeorm'
import { RequestContext, ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import { parseProjectPipelineLifecycleEvent } from '@xpert-ai/contracts'
import { ReadPipelineResultQuery, PipelineResultView } from '../read-pipeline-result.query'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineAttentionEntity,
    ProjectPipelineEventEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity
} from '../../pipeline/persistence/pipeline.entity'
import { pipelineOutputIndex } from '../../pipeline/events/pipeline-output-index'
import { ProjectPipelineEvidenceService } from '../../pipeline/runtime/pipeline-evidence.service'
import { pipelineAssistantIntentSchema } from '../../pipeline/runtime/pipeline-assistant-intent.schema'
import { pipelineProjectionConflict } from '../../pipeline/projection/pipeline-projection.errors'

@QueryHandler(ReadPipelineResultQuery)
export class ReadPipelineResultHandler implements IQueryHandler<ReadPipelineResultQuery> {
    constructor(
        private readonly db: DataSource,
        private readonly access: XpertProjectAccessService,
        private readonly evidence: ProjectPipelineEvidenceService,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry,
        private readonly conditions: PipelineConditionReader
    ) {}
    async execute({ projectId, selection, presentOperationId }: ReadPipelineResultQuery): Promise<PipelineResultView> {
        await this.access.assertCanRead(projectId)
        const context = {
            projectId,
            actor: {
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId(),
                userId: RequestContext.currentUserId()
            }
        }
        const scope = projectionScope(context)
        const instance = await this.db.manager.findOneByOrFail(ProjectPipelineInstanceEntity, {
            ...scope,
            id: selection.instanceId
        })
        const round = await this.db.manager.findOneByOrFail(ProjectPipelineRoundEntity, {
            ...scope,
            id: selection.roundId ?? instance.currentRoundId
        })
        const run = await this.db.manager.findOneByOrFail(ProjectPipelineRunEntity, {
            ...scope,
            id: round.runId,
            instanceId: instance.id
        })
        const all = await pipelineOutputIndex(this.db.manager, context, round)
        const offset = selection.offset ?? 0,
            limit = selection.limit ?? 20
        const result: PipelineResultView = {
            instanceId: instance.id,
            title: instance.title,
            runId: run.id,
            roundId: round.id,
            generation: round.generation,
            runState: run.state,
            roundState: round.state,
            currentRoundId: instance.currentRoundId,
            outputs: all.slice(offset, offset + limit),
            nextOffset: offset + limit < all.length ? offset + limit : null,
            conditions: [],
            cards: [],
            presentationUnavailable: []
        }
        const attentions = await this.db.manager.find(ProjectPipelineAttentionEntity, {
            where: { ...scope, roundId: round.id, generation: round.generation, state: 'open' },
            take: 20
        })
        const details = await this.conditions.read(
            context,
            result,
            attentions.map((item) => item.nodeInstanceId)
        )
        result.conditions = attentions.map((item) => ({
            code: item.reasonCode,
            nodeInstanceId: item.nodeInstanceId,
            attentionId: item.id,
            detail: details.get(item.nodeInstanceId)
        }))
        if (selection.eventId) {
            const audit = await this.db.manager.findOneByOrFail(ProjectPipelineEventEntity, {
                ...scope,
                instanceId: instance.id,
                payload: JsonContains({ lifecycleEvents: [{ eventId: selection.eventId }] })
            })
            result.event = parseProjectPipelineLifecycleEvent(
                audit.payload.lifecycleEvents?.find((item) => item.eventId === selection.eventId)
            )
            if (result.event.roundId !== round.id) throw pipelineProjectionConflict('PIPELINE_EVENT_ROUND_MISMATCH')
        }
        if (selection.outputKey) {
            const output = all.find((item) => item.key === selection.outputKey)
            if (!output) throw pipelineProjectionConflict('EVIDENCE_NOT_FOUND')
            const value = await this.evidence.verify(context, output.evidence)
            if (Buffer.byteLength(JSON.stringify(value)) > 24000) result.valueUnavailable = 'EVIDENCE_TOO_LARGE'
            else result.value = value
        }
        const presentKeys = presentOperationId
            ? all.filter((item) => item.operationId === presentOperationId).map((item) => item.key)
            : selection.presentKeys
        if (presentKeys?.length) {
            const selected = presentKeys.map((key) => {
                const output = all.find((item) => item.key === key)
                if (!output) throw pipelineProjectionConflict('EVIDENCE_NOT_FOUND')
                return output
            })
            for (const operationId of new Set(selected.map((item) => item.operationId))) {
                const operation = await this.db
                    .getRepository(ProjectPipelineOperationEntity)
                    .createQueryBuilder('op')
                    .addSelect('op.assistantIntent')
                    .where({ ...scope, id: operationId })
                    .getOneOrFail()
                const outputs = Object.fromEntries(
                    selected
                        .filter((item) => item.operationId === operationId)
                        .map((item) => [item.port, item.evidence])
                )
                for (const reference of Object.values(outputs)) await this.evidence.verify(context, reference)
                if (!operation.assistantIntent) {
                    result.presentationUnavailable.push(operationId)
                    continue
                }
                const intent = pipelineAssistantIntentSchema.parse(operation.assistantIntent)
                const adapter = this.adapters.resolve('assistant_operation', operation.handlerRef, context.actor)
                const cards = await adapter.resourceCards?.(
                    {
                        ...operation.context,
                        actor: context.actor,
                        executor: {
                            userId: intent.userId,
                            xpertId: intent.xpertId,
                            workspaceId: intent.workspaceId,
                            publishedVersion: intent.publishedVersion,
                            executionId: intent.executionId,
                            conversationId: intent.conversationId
                        }
                    },
                    outputs
                )
                if (cards?.length) result.cards.push(...cards.slice(0, 20 - result.cards.length))
                else result.presentationUnavailable.push(operationId)
            }
        }
        return result
    }
}
