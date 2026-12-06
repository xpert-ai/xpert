import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { projectPipelineOperationReceiptSchema } from '@xpert-ai/contracts'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineInstanceEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity
} from '../../pipeline/persistence/pipeline.entity'
import { pipelineAssistantIntentSchema } from '../../pipeline/runtime/pipeline-assistant-intent.schema'
import {
    ReadProjectPipelineOperationQuery,
    ProjectPipelineOperationRecord
} from '../read-project-pipeline-operation.query'

@QueryHandler(ReadProjectPipelineOperationQuery)
export class ReadProjectPipelineOperationHandler implements IQueryHandler<ReadProjectPipelineOperationQuery> {
    constructor(
        @InjectRepository(ProjectPipelineOperationEntity)
        private readonly operations: Repository<ProjectPipelineOperationEntity>,
        private readonly access: ProjectAccessRuntimeService
    ) {}

    async execute({
        context,
        operationId,
        mode
    }: ReadProjectPipelineOperationQuery): Promise<ProjectPipelineOperationRecord> {
        const { actor, projectId } = context
        if (
            RequestContext.currentUserId() !== actor.userId ||
            RequestContext.currentTenantId() !== actor.tenantId ||
            (RequestContext.getOrganizationId() ?? null) !== (actor.organizationId ?? null)
        )
            throw new ForbiddenException()
        if (mode === 'edit') await this.access.assertEdit(context)
        else if (!(await this.access.listReadable({ actor, projectIds: [projectId] })).length)
            throw new ForbiddenException()
        const scope = projectionScope(context),
            manager = this.operations.manager
        const operation = await this.operations
            .createQueryBuilder('operation')
            .addSelect('operation.assistantIntent')
            .where({ ...scope, id: operationId })
            .getOne()
        if (!operation) throw new NotFoundException('PIPELINE_OPERATION_NOT_FOUND')
        const [instance, run, round, node] = await Promise.all([
            manager.findOneBy(ProjectPipelineInstanceEntity, { ...scope, id: operation.instanceId }),
            manager.findOneBy(ProjectPipelineRunEntity, {
                ...scope,
                id: operation.runId,
                instanceId: operation.instanceId
            }),
            manager.findOneBy(ProjectPipelineRoundEntity, { ...scope, id: operation.roundId, runId: operation.runId }),
            manager.findOneBy(ProjectPipelineNodeEntity, {
                ...scope,
                id: operation.nodeInstanceId,
                roundId: operation.roundId
            })
        ])
        if (!instance || !run || !round || !node) throw new NotFoundException('PIPELINE_OPERATION_NOT_FOUND')
        const intent = operation.assistantIntent ? pipelineAssistantIntentSchema.parse(operation.assistantIntent) : null
        return {
            id: operation.id,
            nodeKey: node.nodeKey,
            context: operation.context,
            executor: intent
                ? {
                      ...(intent.userId ? { userId: intent.userId } : {}),
                      xpertId: intent.xpertId,
                      workspaceId: intent.workspaceId,
                      publishedVersion: intent.publishedVersion,
                      executionId: intent.executionId,
                      conversationId: intent.conversationId
                  }
                : null,
            receipt: operation.receipt
                ? (projectPipelineOperationReceiptSchema.parse(
                      operation.receipt
                  ) as ProjectPipelineOperationRecord['receipt'])
                : null,
            active:
                instance.currentRunId === run.id &&
                instance.currentRoundId === round.id &&
                round.generation === operation.context.work.generation &&
                round.inputDigest === operation.context.work.inputDigest &&
                ['active', 'waiting'].includes(run.state) &&
                node.projection.state.freshness === 'current' &&
                !['completed', 'failed', 'cancelled'].includes(node.projection.state.lifecycle) &&
                !['accepted', 'rejected', 'failed', 'cancelled', 'superseded'].includes(operation.state)
        }
    }
}
