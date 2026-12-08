import { pipelineObservationSchedule } from './pipeline-observation-schedule'

const now = new Date('2026-12-07T00:00:00Z')
const unknown = { receipt: { status: 'unknown' as const }, completion: null }

it('backs off unchanged observations across persisted counters, with bounded jitter', () => {
    expect(pipelineObservationSchedule({ ...unknown, unchangedObservations: 0 }, unknown, now, () => 0)).toEqual({
        unchangedObservations: 1,
        nextCheckAt: new Date(now.getTime() + 8_000)
    })
    for (const counter of [8, 16, 1_000]) {
        const next = pipelineObservationSchedule({ ...unknown, unchangedObservations: counter }, unknown, now, () => 1)
        expect(next.nextCheckAt.getTime() - now.getTime()).toBe(300_000)
        expect(next.unchangedObservations).toBeLessThanOrEqual(16)
    }
})

it('keeps normal pending work responsive and resets on actual progress', () => {
    const pending = { receipt: { status: 'pending' as const, receiptKey: 'original' }, completion: null }
    const delayed = pipelineObservationSchedule({ ...pending, unchangedObservations: 10 }, pending, now, () => 1)
    expect(delayed.nextCheckAt.getTime() - now.getTime()).toBe(60_000)
    const changed = pipelineObservationSchedule({ ...unknown, unchangedObservations: 10 }, pending, now)
    expect(changed).toEqual({ unchangedObservations: 0, nextCheckAt: new Date(now.getTime() + 5_000) })
})

it('backs off unavailable acceptance without changing the successful execution receipt', () => {
    const success = {
        receipt: { status: 'succeeded' as const, receiptKey: 'original', outputs: {} },
        completion: { status: 'pending' as const, code: 'EVALUATION_UNAVAILABLE' }
    }
    expect(
        pipelineObservationSchedule(
            { ...success, unchangedObservations: 10 },
            success,
            now,
            () => 1
        ).nextCheckAt.getTime() - now.getTime()
    ).toBe(300_000)
    expect(
        pipelineObservationSchedule(
            { ...success, unchangedObservations: 10 },
            { ...success, completion: { status: 'rejected', code: 'SUBJECT_SUPERSEDED' } },
            now
        ).unchangedObservations
    ).toBe(0)
})
