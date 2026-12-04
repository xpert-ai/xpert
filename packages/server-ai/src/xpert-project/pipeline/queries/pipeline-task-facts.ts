import { In, type EntityManager } from 'typeorm'
import { z } from 'zod/v3'
import { t } from 'i18next'
import {
    projectPipelineConfigurationSchema,
    projectPipelineOperationReceiptSchema,
    type IXpertProjectTaskExecution,
    type ProjectTaskGraph
} from '@xpert-ai/contracts'
import type { ProjectTaskContext } from '@xpert-ai/plugin-sdk'
import type { XpertProjectTask } from '../../entities/project-task.entity'
import type { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'
import { readPipelineTaskOwnership, type PipelineTaskOwnership } from './pipeline-task-ownership'

/** Read immutable run bindings and recorded service receipts, never infer execution from business completion. */
export async function pipelineTaskFacts(
    manager: EntityManager,
    context: ProjectTaskContext,
    tasks: readonly XpertProjectTask[],
    attempts: readonly XpertProjectTaskExecution[],
    ownership?: PipelineTaskOwnership
) {
    const assignees = new Map<string, string>()
    const diagnostics: ProjectTaskGraph['diagnostics'] = []
    const kinds = new Map<string, 'initial' | 'technical_retry'>()
    const services = new Map<
        string,
        {
            runtimeProvider: string
            runtimeServiceRef: string
            runtimeStatus: IXpertProjectTaskExecution['runtimeStatus']
            runtimeStartedAt: string | null
            runtimeCompletedAt: string | null
        }
    >()
    const managed = tasks.filter((task) => task.controlKind === 'pipeline' && task.pipelineInstanceId)
    if (!managed.length) return { assignees, services, kinds, diagnostics }
    const scope = projectionScope(context)
    const { links, nodes, rounds, runs, definitions } =
        ownership ?? (await readPipelineTaskOwnership(manager, context, managed))
    if (!links.length) return { assignees, services, kinds, diagnostics }
    const nodesById = new Map(nodes.map((node) => [node.id, node]))
    const primaryNode = new Map<string, string>()
    for (const link of links) {
        if (!primaryNode.has(link.taskId)) primaryNode.set(link.taskId, link.nodeInstanceId)
    }
    const runsById = new Map(runs.map((run) => [run.id, run]))
    const runByRound = new Map(rounds.map((round) => [round.id, runsById.get(round.runId)]))
    const definitionsById = new Map(definitions.map((row) => [row.id, row.definition]))
    const managedInstances = new Set(managed.map((task) => task.pipelineInstanceId))
    const configs = new Map<string, z.output<typeof projectPipelineConfigurationSchema>>()
    for (const run of runs.filter((run) => managedInstances.has(run.instanceId))) {
        const parsed = projectPipelineConfigurationSchema.safeParse({
            schemaVersion: 1,
            template: definitionsById.get(run.definitionId),
            binding: run.bindingSnapshot
        })
        if (parsed.success) {
            configs.set(run.id, parsed.data)
            continue
        }
        // Invalid snapshots supply no executor facts. Do not normalize them or reuse a different run's binding.
        diagnostics.push({
            providerKey:
                managed.find((task) => task.pipelineInstanceId === run.instanceId)?.providerKey ??
                'platform.project-pipeline',
            message: t('server-ai:Error.ProjectPipelineSnapshotInvalid', { runId: run.id })
        })
    }
    const serviceNodes = new Map<string, string>()
    const managedNodes = new Map<string, string>()
    for (const task of managed) {
        const node = nodesById.get(primaryNode.get(task.id))
        const run = node && runByRound.get(node.roundId)
        if (!run || run.instanceId !== task.pipelineInstanceId) continue
        const config = configs.get(run.id)
        if (config?.template.executionAuthority !== 'platform') continue
        const spec = config.template.nodes.find((spec) => spec.key === node.nodeKey)
        if (spec?.kind === 'work') managedNodes.set(task.id, node.id)
        const executor = spec?.kind === 'work' ? config.binding.executorBindings?.[spec.executorSlot] : undefined
        if (executor?.kind === 'assistant') assignees.set(task.id, z.string().uuid().parse(executor.selectionKey))
        if (executor?.kind === 'service') serviceNodes.set(task.id, node.id)
    }
    const managedAttempts = attempts.filter((attempt) => managedNodes.has(attempt.taskId) && attempt.sourceKey)
    if (!managedAttempts.length) return { assignees, services, kinds, diagnostics }
    const operations = await manager.find(ProjectPipelineOperationEntity, {
        where: { ...scope, id: In(managedAttempts.map((attempt) => attempt.sourceKey)) }
    })
    for (const attempt of managedAttempts) {
        const operation = operations.find(
            (operation) =>
                operation.id === attempt.sourceKey && operation.nodeInstanceId === managedNodes.get(attempt.taskId)
        )
        if (!operation || operation.kind !== 'operation') continue
        // The managed coordinator increments this ordinal only after an authorized technical retry.
        kinds.set(attempt.id, operation.attempt === 1 ? 'initial' : 'technical_retry')
        if (!serviceNodes.has(attempt.taskId) || attempt.agentExecutionId || attempt.invocationId) continue
        const receipt = operation.receipt ? projectPipelineOperationReceiptSchema.parse(operation.receipt) : null
        if (receipt?.execution) continue
        const terminal = receipt && ['succeeded', 'failed', 'cancelled'].includes(receipt.status)
        services.set(attempt.id, {
            runtimeProvider: 'pipeline-service',
            runtimeServiceRef: operation.handlerRef,
            runtimeStatus:
                receipt?.status === 'pending'
                    ? 'running'
                    : (receipt?.status ?? (operation.state === 'queued' ? 'queued' : 'unknown')),
            runtimeStartedAt: operation.dispatchStartedAt?.toISOString() ?? null,
            runtimeCompletedAt: terminal ? (operation.terminalObservedAt?.toISOString() ?? null) : null
        })
    }
    return { assignees, services, kinds, diagnostics }
}
