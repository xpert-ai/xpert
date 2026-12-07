import { assessExecutionActivity, type ExecutionObservationActivity } from '@xpert-ai/contracts'
import { observationInterval, observationOverlap, summarizeObservations } from './observation-metrics'
import { observationActivity } from './observation-activity'

const epoch = Date.parse('2026-12-07T00:00:00Z')
const at = (minute: number) => new Date(epoch + minute * 60000).toISOString()
const activity = (minute: number): ExecutionObservationActivity => ({
    lastToolStartedAt: at(minute - 1),
    lastToolCompletedAt: at(minute),
    lastActivityAt: at(minute),
    coverage: 'partial',
    openToolCalls: 0,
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

describe('execution activity observation', () => {
    it('stops at the last receipt at the exact inactivity threshold and preserves raw status', () => {
        expect(assessExecutionActivity(record, epoch + 26 * 60000).state).toBe('running')
        expect(assessExecutionActivity(record, epoch + 27 * 60000)).toMatchObject({
            state: 'suspected_stale',
            endAt: at(12),
            inactivityThresholdMinutes: 15
        })
        expect(assessExecutionActivity(record, epoch + 7 * 86400000).endAt).toBe(at(12))
        expect(record.status).toBe('running')
        expect(record.completedAt).toBeNull()
    })
    it('does not make missing historical activity into seven days of execution', () => {
        const missing = { ...record, activity: undefined }
        expect(assessExecutionActivity(missing, epoch + 7 * 86400000)).toMatchObject({
            state: 'unverified',
            endAt: null
        })
        expect(observationInterval(missing, epoch, epoch + 7 * 86400000, epoch + 7 * 86400000)).toBeNull()
        expect(observationOverlap([missing], epoch, epoch + 7 * 86400000, epoch + 7 * 86400000)).toEqual([])
    })
    it('excludes stale, unknown and waiting runs from the displayed running total', () => {
        const rows = [
            record,
            { ...record, id: 'fresh', activity: activity(59) },
            { ...record, id: 'missing', activity: undefined },
            { ...record, id: 'waiting', activity: { ...activity(12), waitState: 'input_wait' as const } }
        ]
        const summary = summarizeObservations(rows, epoch, epoch + 60 * 60000, epoch + 60 * 60000, at(60))
        expect(summary.statuses.running).toBe(4)
        expect(summary.displayStatuses).toMatchObject({ running: 1, suspected_stale: 1, waiting: 1, unverified: 1 })
        expect(summary.overlap.at(-1)?.displayStatuses).toMatchObject({ running: 1, suspected_stale: 0, waiting: 0 })
    })
    it('does not call a known stale endpoint unknown merely because it precedes the visible range', () => {
        const summary = summarizeObservations(
            [record],
            epoch + 30 * 60000,
            epoch + 60 * 60000,
            epoch + 60 * 60000,
            at(60)
        )
        expect(summary.overlap).toEqual([])
        expect(summary.unknownEnds).toBe(0)
        expect(summary.displayStatuses.suspected_stale).toBe(1)
    })
    it('keeps explicit waits finite, does not treat open calls as heartbeats, and recovers with a new receipt', () => {
        expect(
            assessExecutionActivity(
                { ...record, activity: { ...activity(12), waitState: 'paused' } },
                epoch + 60 * 60000
            )
        ).toMatchObject({ state: 'waiting', endAt: at(12) })
        expect(
            assessExecutionActivity({ ...record, activity: { ...activity(12), openToolCalls: 1 } }, epoch + 60 * 60000)
                .state
        ).toBe('suspected_stale')
        expect(assessExecutionActivity({ ...record, activity: activity(59) }, epoch + 60 * 60000).state).toBe('running')
    })
    it('accepts a current owner lease for long calls, rejects expiry, and does not invent legacy renewal times', () => {
        const live = {
            ...record,
            activity: { ...activity(58), ownerLeaseRenewedAt: at(58), ownerLeaseExpiresAt: at(61) }
        }
        expect(assessExecutionActivity(live, epoch + 60 * 60000).state).toBe('running')
        expect(assessExecutionActivity(live, epoch + 74 * 60000)).toMatchObject({
            state: 'suspected_stale',
            endAt: at(58)
        })
        expect(
            assessExecutionActivity(
                { ...record, activity: { ...activity(12), ownerLeaseExpiresAt: at(61) } },
                epoch + 60 * 60000
            ).state
        ).toBe('suspected_stale')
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
        const summary = summarizeObservations([resumed, completed], epoch, epoch + 60 * 60000, asOf, at(30))
        expect(summary.displayStatuses).toMatchObject({ running: 1, success: 1, unverified: 0 })
        expect(summary.unknownEnds).toBe(0)
        expect(summary.overlap).toEqual([expect.objectContaining({ start: at(0), end: at(10), count: 2 })])
        expect(assessExecutionActivity(completed, observedAt)).toMatchObject({ state: 'success', endAt: at(20) })
        expect(assessExecutionActivity({ ...record, activity: activity(31) }, observedAt)).toMatchObject({
            state: 'unverified',
            endAt: null
        })
    })
    it('allowlists receipt facts and preserves unknown historical coverage', () => {
        expect(observationActivity(undefined).coverage).toBe('unavailable')
        expect(
            observationActivity({
                startedAt: at(0),
                waitState: null,
                receipts: { lastToolStartedAt: at(10), lastToolCompletedAt: at(12), openToolCalls: 0, secret: 'hidden' }
            })
        ).toMatchObject({ ...activity(12), lastToolStartedAt: at(10) })
    })
})
