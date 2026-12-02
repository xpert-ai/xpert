import { In, type EntityManager } from 'typeorm'
import {
    projectPipelineDefinitionShapeSchema,
    projectPipelineProjectionNodeSchema,
    type ProjectPipelineProjectionNode,
    type ProjectTaskNode
} from '@xpert-ai/contracts'
import type { ProjectTaskContext } from '@xpert-ai/plugin-sdk'
import type { XpertProjectTask } from '../../entities/project-task.entity'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import { ProjectPipelineInstanceEntity, type ProjectPipelineNodeEntity } from '../persistence/pipeline.entity'
import { readPipelineTaskOwnership, type PipelineTaskOwnership } from './pipeline-task-ownership'

export function pipelineTaskDisposition(
    owners: readonly ProjectPipelineProjectionNode[]
): XpertProjectTask['pipelineDisposition'] {
    // A shared task remains current while any owner can still select it; business status is independent.
    return owners.length && owners.every((node) => node.state.freshness === 'superseded')
        ? 'superseded'
        : owners.length && owners.every((node) => node.state.applicability === 'excluded')
          ? 'excluded'
          : 'active'
}

/** Older stored tasks may lack selection metadata. Read the exact current projection without rewriting history. */
export async function readTaskPipelineInfo(
    manager: EntityManager,
    context: ProjectTaskContext,
    tasks: readonly XpertProjectTask[],
    loaded?: PipelineTaskOwnership
) {
    const instancesById = new Map<string, Pick<ProjectPipelineInstanceEntity, 'title' | 'currentRoundId'>>()
    const dispositions = new Map<string, XpertProjectTask['pipelineDisposition']>()
    const placement = new Map<string, Pick<ProjectTaskNode, 'pipelineStages' | 'pipelineApprovalTaskId'>>()
    const result = { instancesById, dispositions, placement }
    const ids = new Set(tasks.flatMap((task) => (task.pipelineInstanceId ? [task.pipelineInstanceId] : [])))
    if (!ids.size) return result
    const scope = projectionScope(context)
    const instances = await manager.find(ProjectPipelineInstanceEntity, {
        where: { ...scope, id: In([...ids]) },
        select: { id: true, title: true, currentRoundId: true }
    })
    for (const instance of instances) instancesById.set(instance.id, instance)
    if (!instances.length) return result
    const { links, nodes, rounds, runs, definitions } =
        loaded ?? (await readPipelineTaskOwnership(manager, context, tasks))
    const templates = new Map<
        string,
        {
            stages: Map<string, NonNullable<ProjectTaskNode['pipelineStages']>[number]>
            approvals: Map<string, string>
        }
    >()
    for (const row of definitions) {
        const parsed = projectPipelineDefinitionShapeSchema.safeParse(row.definition)
        // An unsupported historical template must not hide the rest of the task index.
        if (!parsed.success) continue
        const definition = parsed.data
        const approvals = new Map<string, string>()
        if (definition.executionAuthority === 'platform') {
            for (const node of definition.nodes) {
                if (node.kind === 'work' && node.presentation?.foldIntoApproval)
                    approvals.set(node.key, node.presentation.foldIntoApproval)
            }
        }
        templates.set(row.id, { stages: new Map(definition.stages.map((stage) => [stage.key, stage])), approvals })
    }
    const runsById = new Map(runs.map((run) => [run.id, run]))
    const runByRound = new Map(rounds.map((round) => [round.id, runsById.get(round.runId)]))
    const nodeById = new Map(nodes.map((node) => [node.id, node]))
    const projections = new Map(
        nodes.map((node) => [node.id, projectPipelineProjectionNodeSchema.parse(node.projection)])
    )
    const ownersByTask = new Map<string, ProjectPipelineNodeEntity[]>()
    const approvalTasks = new Map<string, string>()
    const approvalKey = (node: ProjectPipelineNodeEntity, key: string) =>
        JSON.stringify([node.roundId, node.expansionKey, key])
    for (const link of links) {
        const node = nodeById.get(link.nodeInstanceId)
        if (!node?.taskIds.includes(link.taskId)) continue
        const owners = ownersByTask.get(link.taskId) ?? []
        owners.push(node)
        ownersByTask.set(link.taskId, owners)
        if (node.taskIds.length === 1 && projections.get(node.id)?.kind === 'human_gate')
            approvalTasks.set(approvalKey(node, node.nodeKey), link.taskId)
    }
    for (const task of tasks) {
        const instance = instancesById.get(task.pipelineInstanceId)
        if (!instance) continue
        const owners = (ownersByTask.get(task.id) ?? []).filter(
            (node) => runByRound.get(node.roundId)?.instanceId === task.pipelineInstanceId
        )
        const current = owners.filter(
            (node) => node.roundId === instance.currentRoundId && node.disposition === 'active'
        )
        const retired = task.pipelineDisposition === 'removed' || task.pipelineDisposition === 'superseded'
        if (!retired && current.length)
            dispositions.set(task.id, pipelineTaskDisposition(current.map((node) => projections.get(node.id)!)))
        // Historical links cannot supply a current task's stage after a provider changes its projection.
        const historical = retired || task.pipelineDisposition === 'excluded' || task.controlKind === 'pipeline'
        const selected = current.length ? current : historical ? owners : []
        const stages = new Map<string, NonNullable<ProjectTaskNode['pipelineStages']>[number]>()
        let pipelineApprovalTaskId: string | undefined
        for (const node of selected) {
            const template = templates.get(runByRound.get(node.roundId)!.definitionId)
            const stage = template?.stages.get(projections.get(node.id)!.stageKey)
            if (stage) stages.set(stage.key, stage)
            const gate = template?.approvals.get(node.nodeKey)
            if (selected.length === 1 && gate) pipelineApprovalTaskId = approvalTasks.get(approvalKey(node, gate))
        }
        if (stages.size)
            placement.set(task.id, {
                pipelineStages: [...stages.values()].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key)),
                pipelineApprovalTaskId
            })
    }
    return result
}
