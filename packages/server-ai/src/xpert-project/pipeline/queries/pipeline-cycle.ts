import type { EntityManager } from 'typeorm'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import { projectionScope } from '../../services/task-projection/project-task-projection.writer'
import {
    ProjectPipelineEventEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineRoundEntity
} from '../persistence/pipeline.entity'

type Instance = Pick<ProjectPipelineInstanceEntity, 'id' | 'revision' | 'currentRunId' | 'currentRoundId' | 'authority'>
type Run = Pick<ProjectPipelineRunEntity, 'id' | 'instanceId' | 'state' | 'createdAt'>
type Round = Pick<ProjectPipelineRoundEntity, 'id' | 'runId' | 'sequence' | 'state'>
type Event = Pick<ProjectPipelineEventEntity, 'instanceId' | 'revision' | 'type' | 'createdAt' | 'payload'>

/** Only the host coordinator owns the run clock. A projection arrival or a later edit is not a finish. */
export function runClock(instance: Instance, run: Run, round: Round, event?: Event) {
    if (
        instance.authority !== 'platform' ||
        run.instanceId !== instance.id ||
        run.id !== instance.currentRunId ||
        round.id !== instance.currentRoundId ||
        round.runId !== run.id
    )
        return null
    const start = run.createdAt?.getTime()
    if (!Number.isFinite(start)) return null
    const startedAt = run.createdAt.toISOString()
    if (['pending', 'active', 'waiting', 'cancelling'].includes(run.state)) return { startedAt, endedAt: null }
    if (
        !event ||
        event.instanceId !== instance.id ||
        event.revision !== instance.revision ||
        event.payload.roundId !== round.id ||
        (event.payload.runId && event.payload.runId !== run.id)
    )
        return null
    const completed = run.state === 'completed' && round.state === 'completed' && event.type === 'round.advanced'
    const cancelled = run.state === 'cancelled' && event.type === 'run.cancelled'
    if ((!completed && !cancelled) || !(event.createdAt?.getTime() >= start)) return null
    return { startedAt, endedAt: event.createdAt.toISOString() }
}

/** Read only current revisions. Do not load historical payloads or graph contents for the project home. */
export async function currentCycles(
    manager: EntityManager,
    context: ProjectPipelineContext,
    instances: Instance[],
    runs: Run[],
    rounds: Round[]
) {
    const events = await manager
        .createQueryBuilder(ProjectPipelineEventEntity, 'event')
        .innerJoin(
            ProjectPipelineInstanceEntity,
            'instance',
            'instance.id = event.instanceId AND instance.revision = event.revision AND instance.projectId = event.projectId AND instance.tenantId = event.tenantId AND instance.organizationId IS NOT DISTINCT FROM event.organizationId'
        )
        .where(projectionScope(context))
        .andWhere('event.type IN (:...types)', { types: ['round.advanced', 'run.cancelled'] })
        .select(['event.instanceId', 'event.revision', 'event.createdAt', 'event.type'])
        .addSelect("event.payload ->> 'roundId'", 'roundId')
        .addSelect("event.payload ->> 'runId'", 'runId')
        .getRawMany<{
            event_instanceId: string
            event_revision: number
            event_createdAt: Date
            event_type: Event['type']
            roundId: string
            runId: string | null
        }>()
    const byInstance = new Map(
        events.map((e) => [
            e.event_instanceId,
            {
                instanceId: e.event_instanceId,
                revision: e.event_revision,
                type: e.event_type,
                createdAt: e.event_createdAt,
                payload: { roundId: e.roundId, runId: e.runId ?? undefined }
            }
        ])
    )
    const byRun = new Map(runs.map((r) => [r.id, r])),
        byRound = new Map(rounds.map((r) => [r.id, r]))
    return instances.flatMap((instance) => {
        const run = instance.currentRunId && byRun.get(instance.currentRunId)
        const round = instance.currentRoundId && byRound.get(instance.currentRoundId)
        if (!run || !round || run.instanceId !== instance.id || round.runId !== run.id) return []
        return [
            {
                id: instance.id,
                state: run.state,
                rounds: instance.authority === 'platform' ? round.sequence : null,
                clock: runClock(instance, run, round, byInstance.get(instance.id))
            }
        ]
    })
}
export async function projectCycleSummary(manager: EntityManager, context: ProjectPipelineContext) {
    const where = projectionScope(context)
    const instances = await manager.find(ProjectPipelineInstanceEntity, {
        where,
        select: ['id', 'authority', 'currentRunId', 'currentRoundId', 'revision']
    })
    const runs = await manager.find(ProjectPipelineRunEntity, {
        where,
        select: ['id', 'instanceId', 'createdAt', 'state']
    })
    const rounds = await manager.find(ProjectPipelineRoundEntity, {
        where,
        select: ['id', 'runId', 'sequence', 'state']
    })
    const cycles = await currentCycles(manager, context, instances, runs, rounds)
    const done = cycles.filter((row) => row.state === 'completed')
    const timed = done
        .flatMap(({ id, clock }) =>
            clock?.endedAt
                ? [
                      {
                          id,
                          end: Date.parse(clock.endedAt),
                          duration: Date.parse(clock.endedAt) - Date.parse(clock.startedAt)
                      }
                  ]
                : []
        )
        .sort((a, b) => b.end - a.end)
    return {
        total: instances.length,
        completed: done.length,
        waiting: cycles.filter((c) => c.state === 'waiting').length,
        samples: timed.length,
        latestMs: timed[0]?.duration ?? null,
        latestInstanceId: timed[0]?.id ?? null,
        meanMs: timed.length ? timed.reduce((sum, row) => sum + row.duration, 0) / timed.length : null
    }
}
