import { In, type EntityManager } from 'typeorm'
import type { ProjectTaskContext } from '@xpert-ai/plugin-sdk'
import type { XpertProjectTask } from '../../entities/project-task.entity'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineDefinitionEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineTaskLinkEntity
} from '../persistence/pipeline.entity'

export interface PipelineTaskOwnership {
    links: ProjectPipelineTaskLinkEntity[]
    nodes: ProjectPipelineNodeEntity[]
    rounds: ProjectPipelineRoundEntity[]
    runs: ProjectPipelineRunEntity[]
    definitions: ProjectPipelineDefinitionEntity[]
}

/** Resolve exact primary links and each run's pinned definition within the project scope. */
export async function readPipelineTaskOwnership(
    manager: EntityManager,
    context: ProjectTaskContext,
    rows: readonly XpertProjectTask[]
): Promise<PipelineTaskOwnership> {
    const empty: PipelineTaskOwnership = { links: [], nodes: [], rounds: [], runs: [], definitions: [] }
    const tasks = rows.filter((task) => task.pipelineInstanceId)
    if (!tasks.length) return empty
    const scope = projectionScope(context)
    const links = await manager.find(ProjectPipelineTaskLinkEntity, {
        where: { ...scope, taskId: In(tasks.map((task) => task.id)), relation: 'primary' }
    })
    if (!links.length) return empty
    const nodes = await manager.find(ProjectPipelineNodeEntity, {
        where: { ...scope, id: In(links.map((link) => link.nodeInstanceId)) }
    })
    const rounds = await manager.find(ProjectPipelineRoundEntity, {
        select: ['id', 'runId'],
        where: { ...scope, id: In([...new Set(nodes.map((node) => node.roundId))]) }
    })
    const runs = await manager.find(ProjectPipelineRunEntity, {
        where: { ...scope, id: In([...new Set(rounds.map((round) => round.runId))]) }
    })
    const definitions = await manager.find(ProjectPipelineDefinitionEntity, {
        where: { ...scope, id: In([...new Set(runs.map((run) => run.definitionId))]) }
    })
    return { links, nodes, rounds, runs, definitions }
}
