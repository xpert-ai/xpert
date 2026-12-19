import { runClock } from './pipeline-cycle'
describe('host run time evidence', () => {
    const instance = { id: 'i', currentRunId: 'r', currentRoundId: 'b', revision: 9, authority: 'platform' as const }
    const run = { instanceId: 'i', id: 'r', state: 'completed' as const, createdAt: new Date(100) }
    const round = { id: 'b', runId: 'r', sequence: 2, state: 'completed' as const }
    const event = {
        instanceId: 'i',
        revision: 9,
        type: 'round.advanced' as const,
        createdAt: new Date(2000),
        payload: { roundId: 'b' }
    }
    it('includes earlier rounds and freezes at the final transition', () => {
        expect(runClock(instance, run, round, event)).toEqual({
            startedAt: run.createdAt.toISOString(),
            endedAt: event.createdAt.toISOString()
        })
    })
    it('does not infer a finish from an edit or a stale event', () => {
        expect(runClock(instance, run, round)).toBeNull()
        for (const value of [
            { revision: 8 },
            { instanceId: 'other' },
            { payload: { roundId: 'a' } },
            { payload: { roundId: 'b', runId: 'other' } },
            { createdAt: new Date(50) },
            { type: 'operation.observed' as const }
        ]) {
            expect(runClock(instance, run, round, { ...event, ...value })).toBeNull()
        }
        expect(runClock({ ...instance, authority: 'provider' }, run, round, event)).toBeNull()
    })
    it('keeps active and waiting operations live and requires a cancellation event to stop a cancelled clock', () => {
        expect(runClock(instance, { ...run, state: 'waiting' }, round, event)?.endedAt).toBeNull()
        expect(runClock(instance, { ...run, state: 'active' }, round)?.endedAt).toBeNull()
        expect(runClock(instance, { ...run, state: 'cancelled' }, round, event)).toBeNull()
        expect(
            runClock(instance, { ...run, state: 'cancelled' }, round, { ...event, type: 'run.cancelled' })?.endedAt
        ).toBe(event.createdAt.toISOString())
    })
})
