// A bounded, read-only explanation of current persisted work. Never observe an executor or retry it here.
import { Injectable } from '@nestjs/common'
import { AuthorizationService } from '@xpert-ai/server-core'
import { ProjectPipelineContributionRegistry, type ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { DataSource, In } from 'typeorm'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { readOperationDispatchTasks } from '../../services/project-task-delegations'
import { resolveTaskReadAccess } from '../../services/project-task-read-access'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineInstanceEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineTaskLinkEntity
} from '../persistence/pipeline.entity'
import { pipelineCommandCapability } from '../runtime/pipeline-command-authority'
import { pipelineDispatchEnabled } from '../runtime/pipeline-dispatch-policy'
import { pipelineRecoveryAccess } from '../runtime/pipeline-owner-loss'
import { pipelineRetryReason } from '../runtime/pipeline-retry'

export interface PipelineConditionDetail {
    operationId: string
    attempt: number
    operationState: string
    failureCode?: string
    taskIds: string[]
    delegatedTaskIds: string[]
    sameRoundRetry: boolean
}

@Injectable()
export class PipelineConditionReader {
    constructor(
        private readonly db: DataSource,
        private readonly access: ProjectAccessRuntimeService,
        private readonly catalog: ProjectPipelineContributionRegistry,
        private readonly authorization: AuthorizationService
    ) {}

    async read(
        context: ProjectPipelineContext,
        identity: { instanceId: string; runId: string; roundId: string; generation: number },
        nodeIds: string[]
    ) {
        const result = new Map<string, PipelineConditionDetail>()
        if (!nodeIds.length) return result
        const { canExecute } = await resolveTaskReadAccess(this.access, context, this.authorization)
        const scope = projectionScope(context)
        const { instanceId, runId, roundId, generation } = identity
        const permitted = canExecute && pipelineCommandCapability().allowed && pipelineDispatchEnabled()
        const descriptors = permitted
            ? this.catalog.listForActor(context.actor).flatMap((item) => item.descriptors)
            : []
        return this.db.transaction('REPEATABLE READ', async (manager) => {
            const instance = await manager.findOneBy(ProjectPipelineInstanceEntity, {
                ...scope,
                id: instanceId,
                currentRunId: runId,
                currentRoundId: roundId
            })
            if (instance?.authority !== 'platform') return result
            const run = await manager.findOneBy(ProjectPipelineRunEntity, { ...scope, id: runId, instanceId })
            const round = await manager.findOneBy(ProjectPipelineRoundEntity, {
                ...scope,
                id: roundId,
                runId,
                generation
            })
            if (!run || !round) return result
            const ids = In([...new Set(nodeIds)].slice(0, 20))
            const nodes = await manager.find(ProjectPipelineNodeEntity, {
                where: { ...scope, id: ids, roundId, disposition: 'active' }
            })
            const links = await manager.find(ProjectPipelineTaskLinkEntity, {
                where: { ...scope, nodeInstanceId: ids, relation: 'primary' }
            })
            const operations = await manager.find(ProjectPipelineOperationEntity, {
                where: { ...scope, instanceId, runId, roundId, nodeInstanceId: ids },
                order: { attempt: 'DESC' }
            })
            for (const node of nodes) {
                const attempts = operations.filter((op) => op.nodeInstanceId === node.id)
                const op = attempts[0]
                if (
                    !op ||
                    !['failed', 'rejected', 'unknown', 'pending'].includes(op.state) ||
                    op.context.work.generation !== generation ||
                    op.context.work.operationId !== op.id
                )
                    continue
                const code = op.receipt && 'code' in op.receipt ? op.receipt.code : undefined
                const taskIds = links
                    .filter((link) => link.nodeInstanceId === node.id && node.taskIds.includes(link.taskId))
                    .map((link) => link.taskId)
                    .slice(0, 20)
                const sameRoundRetry =
                    permitted &&
                    ['active', 'waiting'].includes(run.state) &&
                    round.state === 'active' &&
                    !pipelineRetryReason(
                        op,
                        node,
                        run,
                        descriptors.find((d) => d.kind === 'operation' && d.ref === op.handlerRef),
                        attempts.length,
                        new Date()
                    ) &&
                    (await pipelineRecoveryAccess(manager, context, op)) === 'ready'
                const delegatedTaskIds =
                    op.receipt?.execution?.kind === 'assistant_task' && op.receipt.execution.executionId === op.id
                        ? await readOperationDispatchTasks(manager, context, op.id, taskIds)
                        : []
                result.set(node.id, {
                    operationId: op.id,
                    attempt: op.attempt,
                    operationState: op.state,
                    failureCode: code && /^[A-Za-z][A-Za-z0-9_]{0,95}$/.test(code) ? code : undefined,
                    taskIds,
                    delegatedTaskIds,
                    sameRoundRetry
                })
            }
            return result
        })
    }
}
