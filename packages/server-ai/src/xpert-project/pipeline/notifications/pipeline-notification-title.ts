import { In, IsNull, type EntityManager } from 'typeorm'
import {
    ProjectPipelineInstanceEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity,
    type ProjectPipelineOperationEntity
} from '../persistence/pipeline.entity'

const separator = ' · '
const maxTitle = 240

function shorten(text: string, limit: number) {
    if (text.length <= limit) return text
    return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

/** Keep the status suffix intact for clients that display it separately from the subject. */
export function pipelineNotificationTitle(run: string, status: string, node?: string) {
    const available = maxTitle - status.length - separator.length
    if (available < 1) return shorten(status, maxTitle)
    const name = node?.trim()
    if (!name || available < separator.length + 2) return shorten(run, available) + separator + status
    const budget = available - separator.length
    const left = Math.max(Math.floor(budget / 2), budget - name.length)
    const subject = shorten(run, left)
    return [subject, shorten(name, budget - subject.length), status].join(separator)
}

type NodeTitle = { id: string; projectId: string; runId: string; roundId: string; title: string | null }

/** Read only the labels for an authorized page. A node ID alone cannot establish the source run. */
export async function pipelineNotificationNodes(
    manager: EntityManager,
    scope: { tenantId: string; organizationId: string | null },
    targets: { projectId: string; nodeInstanceId: string }[]
) {
    const rows = targets.length
        ? await manager
              .createQueryBuilder(ProjectPipelineNodeEntity, 'node')
              .innerJoin(
                  ProjectPipelineRoundEntity,
                  'r',
                  'r.id = node.roundId AND r.projectId = node.projectId AND r.tenantId = node.tenantId AND r.organizationId IS NOT DISTINCT FROM node.organizationId'
              )
              .where({
                  tenantId: scope.tenantId,
                  organizationId: scope.organizationId ?? IsNull(),
                  projectId: In([...new Set(targets.map((item) => item.projectId))]),
                  id: In([...new Set(targets.map((item) => item.nodeInstanceId))])
              })
              .select('node.id', 'id')
              .addSelect('node.projectId', 'projectId')
              .addSelect('node.roundId', 'roundId')
              .addSelect('r.runId', 'runId')
              .addSelect("node.projection ->> 'title'", 'title')
              .getRawMany<NodeTitle>()
        : []
    const byId = new Map(rows.map((row) => [row.id, row]))
    return (projectId: string, source: { nodeInstanceId?: string; roundId?: string; runId?: string }) => {
        const row = source.nodeInstanceId ? byId.get(source.nodeInstanceId) : undefined
        if (row?.projectId === projectId && row.roundId === source.roundId && row.runId === source.runId)
            return row.title ?? undefined
        return undefined
    }
}

/** Check unresolved executions without loading the instance subject and the run's entire binding snapshot. */
export function currentInspectionRun(manager: EntityManager, row: ProjectPipelineOperationEntity) {
    return manager
        .createQueryBuilder(ProjectPipelineInstanceEntity, 'instance')
        .innerJoin(
            ProjectPipelineRunEntity,
            'run',
            'run.id = instance.currentRunId AND run.instanceId = instance.id AND run.projectId = instance.projectId AND run.tenantId = instance.tenantId AND run.organizationId IS NOT DISTINCT FROM instance.organizationId'
        )
        .where({
            id: row.instanceId,
            projectId: row.projectId,
            tenantId: row.tenantId,
            organizationId: row.organizationId ?? IsNull(),
            currentRunId: row.runId,
            currentRoundId: row.roundId
        })
        .andWhere('run.state IN (:...states)', { states: ['active', 'waiting'] })
        .select('instance.title', 'title')
        .getRawOne<{ title: string }>()
}
