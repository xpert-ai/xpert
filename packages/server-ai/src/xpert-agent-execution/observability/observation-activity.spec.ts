import { assessExecutionActivity, type ExecutionObservationActivity } from '@xpert-ai/contracts'
import { observationInterval, observationOverlap, summarizeObservations } from './observation-metrics'
import { observationActivity } from './observation-activity'

const epoch = Date.parse('2026-12-07T00:00:00Z')
const at = (minute: number) => new Date(epoch + minute * 60000).toISOString()
const activity = (minute: number): ExecutionObservationActivity => ({
    lastEventAt: null,
    lastToolStartedAt: at(minute - 1),
    lastToolCompletedAt: at(minute),
    lastActivityAt: at(minute),
    coverage: 'partial',
    waitState: null
})
const record = {
    id: 'run',
    assistantId: 'a',
    conversationId: 'c',
    status: 'running' as const,
    createdAt: at(0),
    completedAt: null,
    elapsedTimeMs: null,
    activity: activity(12)
}

const assessed = (value: typeof record, observedAt: number) => ({
    ...value,
    assessment: assessExecutionActivity(value, observedAt)
})

describe('execution activity observation', () => {
    it('stops at the last receipt at the exact inactivity threshold and preserves raw status', () => {
        expect(assessExecutionActivity(record, epoch + 26 * 60000).state).toBe('running')
        expect(assessExecutionActivity(record, epoch + 27 * 60000)).toMatchObject({
            state: 'suspected_stale',
            endAt: at(12)
        })
        expect(assessExecutionActivity(record, epoch + 7 * 86400000).endAt).toBe(at(12))
        expect(record.status).toBe('running')
        expect(record.completedAt).toBeNull()
    })
    it('does not extend records with unavailable activity evidence to seven days', () => {
        const missing = { ...record, activity: observationActivity(undefined) }
        expect(assessExecutionActivity(missing, epoch + 7 * 86400000)).toMatchObject({
            state: 'unverified',
            endAt: null
        })
        expect(
            observationInterval(
                assessed(missing, epoch + 7 * 86400000),
                epoch,
                epoch + 7 * 86400000,
                epoch + 7 * 86400000
            )
        ).toBeNull()
        expect(
            observationOverlap(
                [assessed(missing, epoch + 7 * 86400000)],
                epoch,
                epoch + 7 * 86400000,
                epoch + 7 * 86400000
            )
        ).toEqual([])
    })
    it('excludes stale, unknown and waiting runs from the displayed running total', () => {
        const rows = [
            record,
            { ...record, id: 'fresh', activity: activity(59) },
            { ...record, id: 'missing', activity: observationActivity(undefined) },
            { ...record, id: 'waiting', activity: { ...activity(12), waitState: 'input_wait' as const } }
        ]
        const summary = summarizeObservations(
            rows.map((value) => assessed(value, epoch + 60 * 60000)),
            epoch,
            epoch + 60 * 60000,
            epoch + 60 * 60000,
            at(60)
        )
        expect(summary.statuses.running).toBe(4)
        expect(summary.displayStatuses).toMatchObject({ running: 1, suspected_stale: 1, waiting: 1, unverified: 1 })
        expect(summary.overlap.at(-1)?.displayStatuses).toMatchObject({ running: 1, suspected_stale: 0, waiting: 0 })
    })
    it('does not call a known stale endpoint unknown merely because it precedes the visible range', () => {
        const summary = summarizeObservations(
            [assessed(record, epoch + 60 * 60000)],
            epoch + 30 * 60000,
            epoch + 60 * 60000,
            epoch + 60 * 60000,
            at(60)
        )
        expect(summary.overlap).toEqual([])
        expect(summary.unknownEnds).toBe(0)
        expect(summary.displayStatuses.suspected_stale).toBe(1)
    })
    it('keeps explicit waits finite and reassesses new events without changing execution status', () => {
        expect(
            assessExecutionActivity(
                { ...record, activity: { ...activity(12), waitState: 'paused' } },
                epoch + 60 * 60000
            )
        ).toMatchObject({ state: 'waiting', endAt: at(12) })
        expect(assessExecutionActivity({ ...record, activity: activity(59) }, epoch + 60 * 60000).state).toBe('running')
    })
    it('keeps the full execution interval continuous when a new reply arrives after suspected inactivity', () => {
        expect(assessExecutionActivity(record, epoch + 40 * 60000)).toEqual({ state: 'suspected_stale', endAt: at(12) })
        const reply = { ...record, activity: { ...activity(12), lastEventAt: at(59), lastActivityAt: at(59) } }
        const observedAt = epoch + 60 * 60000
        expect(assessExecutionActivity(reply, observedAt)).toEqual({ state: 'running', endAt: at(60) })
        expect(observationInterval(assessed(reply, observedAt), epoch, observedAt, observedAt)).toEqual({
            start: epoch,
            end: observedAt
        })
        expect(observationOverlap([assessed(reply, observedAt)], epoch, observedAt, observedAt)).toMatchObject([
            { start: at(0), end: at(60), count: 1, displayStatuses: { running: 1, suspected_stale: 0 } }
        ])
        expect(record.status).toBe('running')
        expect(record.completedAt).toBeNull()
        expect(assessExecutionActivity({ ...reply, status: 'success', completedAt: at(59) }, observedAt)).toEqual({
            state: 'success',
            endAt: at(59)
        })
        expect(
            assessExecutionActivity({ ...reply, activity: { ...reply.activity, waitState: 'input_wait' } }, observedAt)
                .state
        ).toBe('waiting')
    })
    it('uses terminal results before inactivity and rejects timestamps outside the run/snapshot', () => {
        expect(
            assessExecutionActivity({ ...record, status: 'success', completedAt: at(20) }, epoch + 60 * 60000)
        ).toMatchObject({ state: 'success', endAt: at(20) })
        for (const last of [-1, 61])
            expect(assessExecutionActivity({ ...record, activity: activity(last) }, epoch + 60 * 60000)).toMatchObject({
                state: 'unverified',
                endAt: null
            })
    })
    it('assesses newer evidence at sampling time while clipping a fixed historical window', () => {
        const asOf = epoch + 10 * 60000
        const observedAt = epoch + 30 * 60000
        const resumed = { ...record, activity: activity(29) }
        const completed = { ...record, id: 'done', status: 'success' as const, completedAt: at(20) }
        const summary = summarizeObservations(
            [resumed, completed].map((value) => ({ ...value, assessment: assessExecutionActivity(value, observedAt) })),
            epoch,
            epoch + 60 * 60000,
            asOf,
            at(30)
        )
        expect(summary.displayStatuses).toMatchObject({ running: 1, success: 1, unverified: 0 })
        expect(summary.unknownEnds).toBe(0)
        expect(summary.overlap).toEqual([expect.objectContaining({ start: at(0), end: at(10), count: 2 })])
        expect(assessExecutionActivity(completed, observedAt)).toMatchObject({ state: 'success', endAt: at(20) })
        expect(assessExecutionActivity({ ...record, activity: activity(31) }, observedAt)).toMatchObject({
            state: 'unverified',
            endAt: null
        })
    })
    it('allowlists receipt facts and preserves unavailable evidence', () => {
        expect(observationActivity(undefined).coverage).toBe('unavailable')
        expect(
            observationActivity({
                startedAt: at(0),
                waitState: null,
                receipts: { lastToolStartedAt: at(10), lastToolCompletedAt: at(12), secret: 'hidden' }
            })
        ).toMatchObject({ ...activity(12), lastToolStartedAt: at(10) })
    })
})
