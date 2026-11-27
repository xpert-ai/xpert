import { pipelineRunTimedOut } from './pipeline-run-timeout'

it('reaches a configured deadline at the exact cutoff', () => {
    const createdAt = new Date('2026-01-01T10:00:00Z')
    expect(pipelineRunTimedOut(createdAt, new Date('2026-01-01T13:59:59.999Z'), 240)).toBe(false)
    expect(pipelineRunTimedOut(createdAt, new Date('2026-01-01T14:00:00Z'), 240)).toBe(true)
})

it('honors deadlines longer than 30 days without clamping the configured minutes', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z')
    expect(pipelineRunTimedOut(createdAt, new Date('2026-02-14T23:59:59.999Z'), 64800)).toBe(false)
    expect(pipelineRunTimedOut(createdAt, new Date('2026-02-15T00:00:00Z'), 64800)).toBe(true)
    expect(pipelineRunTimedOut(createdAt, new Date('2026-02-15T00:00:00Z'), Number.MAX_SAFE_INTEGER)).toBe(false)
})
