import type { Attempt } from '../model'
import {
    activityDays,
    projectExecutions,
    metrics,
    bounds,
    concurrency,
    retryGap,
    pendingRetry,
    hasLiveInterval,
    overlaps,
    periodWindow,
    grouped
} from './agent-time'
import { timelineTexts } from './agent-time-i18n'
import { restoreTaskView } from '../view-state'
const time = (ms: number) => new Date(ms).toISOString()
const attempt = (id: string, start: number, end: number, extra: Partial<Attempt> = {}): Attempt => ({
    id,
    taskId: id,
    attempt: 1,
    status: 'succeeded',
    startedAt: time(start),
    completedAt: time(end),
    ...extra
})
const read = (...executions: Attempt[]) => projectExecutions({ tasks: [], executions }, timelineTexts('zh-CN'), 900000)
describe('project execution timeline', () => {
    const child = {
        ...attempt('child', 1, 2),
        invocationId: 'call',
        createdAt: time(1040),
        runtimeProvider: 'loopfactory-codex',
        runtimeCompletedAt: time(6800),
        taskTitle: 'Build'
    }
    const parent = attempt('parent', 0, 2000, {
        agentExecutionId: 'root',
        runtimeStartedAt: time(0),
        runtimeCompletedAt: time(2000)
    })
    it('uses the indexed avatar for the matching Assistant and keeps delegates and reassigned attempts distinct', () => {
        const avatar = { url: 'avatar.png' }
        const task = {
            id: parent.taskId,
            title: 'Review',
            status: 'done' as const,
            kind: 'task' as const,
            parentTaskId: null,
            predecessorIds: [],
            providerKey: null,
            sourceKey: null,
            revision: 1,
            plannedStartAt: null,
            plannedEndAt: null,
            estimatedDurationMs: null,
            actualStartAt: null,
            actualEndAt: null,
            diagnostic: null,
            assigneeXpertId: 'assistant',
            assigneeName: 'Reviewer',
            assigneeAvatar: avatar
        }
        const rows = projectExecutions(
            {
                tasks: [task, { ...task, id: child.taskId }],
                executions: [
                    {
                        ...parent,
                        xpertId: 'assistant',
                        executorName: 'Reviewer',
                        runtimeProvider: 'xpert-task',
                        delegations: [child]
                    },
                    attempt('previous', 7000, 8000, {
                        taskId: parent.taskId,
                        attempt: 2,
                        xpertId: 'previous-assistant',
                        executorName: 'Reviewer'
                    })
                ]
            },
            timelineTexts('zh-CN'),
            900000
        )
        expect(rows[0].avatar).toEqual(avatar)
        expect(rows[1]).toMatchObject({ actor: 'Codex', kind: 'delegate', avatar: undefined })
        expect(rows[2].avatar).toBeUndefined()
        expect(rows[2].actorKey).not.toBe(rows[0].actorKey)
        const unknown = projectExecutions(
            { tasks: [task], executions: [{ ...parent, executorName: 'Reviewer' }] },
            timelineTexts('zh-CN'),
            900000
        )
        expect(unknown[0].avatar).toBeUndefined()
    })
    it('uses stable Assistant identities for same-name choices, grouping and retries', () => {
        const a = attempt('a1', 10, 20, { xpertId: 'first', executorName: 'Reviewer' })
        const b = attempt('b', 30, 40, { xpertId: 'second', executorName: 'Reviewer' })
        const retry = attempt('a2', 50, 60, { xpertId: 'first', executorName: 'Reviewer', taskId: 'a1', attempt: 2 })
        const rows = read(a, b, retry)
        expect(new Set(rows.map((r) => r.actorKey)).size).toBe(2)
        expect(rows.map((r) => r.actor)).toEqual(['Reviewer (1)', 'Reviewer (2)', 'Reviewer (1)'])
        expect(grouped(rows, 'byActor').map((r) => r.attempt.id)).toEqual(['a1', 'a2', 'b'])
        expect(read(b, retry, a).map((r) => r.actor)).toEqual(rows.map((r) => r.actor))
        expect(read(a)[0].actor).toBe('Reviewer')
    })
    it('separates a named Assistant from a coding tool with the same display name', () => {
        const rows = read(child, { ...parent, delegations: [child], xpertId: 'assistant', executorName: 'Codex' })
        expect(rows[0].actorKey).not.toBe(rows[1].actorKey)
        expect(rows[0].actor).not.toBe(rows[1].actor)
    })
    it('counts a nested delegation once across pages and never treats task clocks as runtime clocks', () => {
        const rows = read(child, { ...parent, delegations: [child] }, parent)
        expect(rows).toHaveLength(2)
        expect(rows[1]).toMatchObject({ actor: 'Codex', parent: 'parent', delegatedSpan: true, start: 1040, end: 6800 })
        expect(metrics(rows)).toMatchObject({ success: 2, rate: 1, delegations: 1, provider: 'Codex' })
    })
    it('joins an older dispatch only to its exact visible owner and prefers a measured process start', () => {
        const old = { ...child, timelineParent: { registeredAt: time(1000), parentAttemptId: 'parent' } }
        expect(read(old, parent)[1]).toMatchObject({ start: 1000, delegatedSpan: true, parent: 'parent' })
        expect(read(old)[0]).toMatchObject({ start: null, delegatedSpan: false, parent: undefined })
        expect(read({ ...old, runtimeStartedAt: time(2010) }, parent)[1]).toMatchObject({
            start: 2010,
            delegatedSpan: false
        })
    })
    it('marks an open delegated interval only in the live window, preserving registration provenance', () => {
        const live = {
            ...child,
            status: 'running',
            invocationStatus: 'running' as const,
            completedAt: null,
            runtimeCompletedAt: null,
            timelineParent: { registeredAt: time(1040), parentAttemptId: 'parent' }
        }
        const rows = read(parent, live)
        expect(rows[1]).toMatchObject({ openEnded: true, start: 1040, end: 900000, delegatedSpan: true })
        expect(hasLiveInterval(rows, { start: 0, end: 900000 }, 900000)).toBe(true)
        expect(hasLiveInterval(rows, { start: 0, end: 890000 }, 900000)).toBe(false)
        expect(hasLiveInterval(read(live), { start: 0, end: 900000 }, 900000)).toBe(false)
        expect(read(parent, { ...live, runtimeCompletedAt: time(3200) })[1]).toMatchObject({
            openEnded: false,
            end: 3200
        })
        expect(read(parent, { ...live, completedAt: time(3200) })[1].openEnded).toBe(false)
        expect(read(parent, { ...live, invocationStatus: 'cancelling' })[1].openEnded).toBe(false)
    })
    it('keeps pending technical retry gaps visible across minutes without extending the failed execution', () => {
        const first = attempt('x', 0, 10000, { status: 'failed' })
        const next = attempt('y', 0, 0, {
            taskId: 'x',
            attempt: 2,
            status: 'queued',
            startedAt: null,
            completedAt: null,
            pipelineAttemptKind: 'technical_retry'
        })
        const rows = read(first, next)
        const domain = periodWindow('recent', rows, 125000)!
        expect(pendingRetry(rows[0])).toBe(true)
        expect(domain).toEqual({ start: 0, end: 180000 })
        expect(hasLiveInterval(rows, domain, 125000)).toBe(true)
        expect(concurrency(rows, domain).steps).toContainEqual({ time: 10000, n: 0 })
        expect(pendingRetry(read(first, { ...next, pipelineAttemptKind: 'initial' })[0])).toBe(false)
        const resumed = read(first, { ...next, status: 'running', startedAt: time(150000) })
        expect(pendingRetry(resumed[0])).toBe(false)
        expect(retryGap(resumed[0])).toEqual({ start: 10000, end: 150000 })
    })
    it('does not merge two attempts with the same name or count a callback as a technical retry', () => {
        const first = attempt('x', 0, 1300, {
            runtimeStatus: 'failed',
            runtimeStartedAt: time(0),
            runtimeCompletedAt: time(1200)
        })
        const again = attempt('y', 56000, 58000, { taskId: 'x', attempt: 2 })
        expect(retryGap(read(first, again)[0])).toBeNull()
        const rows = read(first, { ...again, pipelineAttemptKind: 'technical_retry' })
        expect(retryGap(rows[0])).toEqual({ start: 1300, end: 56000 })
        expect(metrics(rows)).toMatchObject({ retries: 1, recovered: 1, rate: 0.5 })
        expect(grouped(rows, 'byTask')[1].previous).toBe(rows[0])
    })
    it('keeps an instantaneous last event on a minute boundary in automatic ranges only', () => {
        const rows = read(attempt('first', 5000, 9000), attempt('end', 10000, 60000), attempt('point', 60000, 60000))
        for (const recent of [true, false]) {
            const range = bounds(rows, recent)!
            expect(rows.filter((row) => overlaps(row, range))).toHaveLength(3)
            expect(concurrency(rows, range).max).toBe(1)
            expect(bounds(rows.slice(0, 2), recent)?.end).toBe(60000)
        }
        expect(overlaps(rows[2], { start: 0, end: 60000 })).toBe(false)
        expect(overlaps(rows[2], { start: 60000, end: 120000 })).toBe(true)
        expect(bounds(rows.slice(2), true)).toEqual({ start: 60000, end: 120000 })
    })
    it('counts simultaneous ends before starts, clips to the selected window and includes all pages', () => {
        const rows = read(
            ...Array.from({ length: 14 }, (_, i) => attempt(String(i), 100, 200)),
            attempt('end', 200, 250)
        )
        expect(concurrency(rows, { start: 150, end: 250 })).toMatchObject({ max: 14, at: 150 })
        expect(concurrency(rows, { start: 200, end: 220 })).toMatchObject({ max: 1, at: 200 })
        expect(overlaps(rows[0], { start: 200, end: 220 })).toBe(false)
        expect(overlaps(rows[0], { start: 110, end: 150 })).toBe(true)
    })
    it('opens the last contiguous activity instead of an empty last hour; all time includes missing clocks', () => {
        const rows = read(
            attempt('old', 0, 2000),
            attempt('a', 250000, 290000),
            attempt('b', 299000, 351000),
            attempt('c', 5, 55, { runtimeStatus: 'unknown' })
        )
        expect(bounds(rows, true)).toEqual({ start: 240000, end: 360000 })
        expect(periodWindow('all', rows, 0)).toBeNull()
        expect(periodWindow('hour', rows, 7200000)).toEqual({ start: 3600000, end: 7200000 })
        expect(metrics(rows)).toMatchObject({ unmeasured: 1, rate: 1 })
    })
    it('never turns an uncertain or live attempt into a successful observation', () => {
        const rows = read(
            attempt('a', 1, 2, { status: 'running', completedAt: null }),
            attempt('b', 1, 2, { status: 'cancelled' }),
            attempt('c', 1, 2, { invocationStatus: 'cancelling' })
        )
        expect(rows.find((r) => r.attempt.id === 'a')?.end).toBe(900000)
        expect(metrics(rows)).toMatchObject({ rate: 0, success: 0, cancelled: 1 })
    })
    it('keeps final failures and cancellations in the denominator, even when the runtime lacks a clock', () => {
        const rows = read(
            attempt('x', 1, 2, { status: 'cancelled', runtimeStatus: 'interrupted' }),
            attempt('y', 1, 2, { status: 'failed', runtimeStatus: 'unknown' }),
            attempt('z', 1, 2)
        )
        expect(metrics(rows)).toMatchObject({ rate: 1 / 3, success: 1, failed: 1, cancelled: 1, unmeasured: 2 })
        const [day] = activityDays(rows).values()
        expect(day.start).toBeLessThanOrEqual(1)
        expect(day.end).toBeGreaterThan(2)
    })
    it('restores independent timeline and legacy pipeline destinations', () => {
        expect(restoreTaskView({ initialTab: 'execution' }).initialTab).toBe('execution')
        expect(restoreTaskView(null, { initialTab: 'execution' }).initialTab).toBe('execution')
        expect(restoreTaskView({ initialTab: 'pipeline', pipelineMode: 'time' }).pipelineMode).toBe('time')
    })
})
