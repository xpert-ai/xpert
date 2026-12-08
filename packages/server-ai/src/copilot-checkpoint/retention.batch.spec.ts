import { QueryFailedError } from 'typeorm'
import { CHECKPOINT_RETENTION_BATCH_BYTES, isRetentionStatementTimeout, selectRetentionBatch } from './retention.batch'

describe('checkpoint retention batch boundaries', () => {
    it('takes an ordered prefix within the payload budget', () => {
        expect(
            selectRetentionBatch(
                ['a', 'b', 'c'],
                [
                    { id: 'c', payloadBytes: '1' },
                    { id: 'b', payloadBytes: String(CHECKPOINT_RETENTION_BATCH_BYTES / 2 + 1) },
                    { id: 'a', payloadBytes: String(CHECKPOINT_RETENTION_BATCH_BYTES / 2) }
                ]
            )
        ).toEqual(['a'])
    })

    it('admits exactly the budget and attempts a single oversized row', () => {
        for (const bytes of [CHECKPOINT_RETENTION_BATCH_BYTES, CHECKPOINT_RETENTION_BATCH_BYTES + 1]) {
            expect(
                selectRetentionBatch(
                    ['a', 'b'],
                    [
                        { id: 'a', payloadBytes: String(bytes) },
                        { id: 'b', payloadBytes: '1' }
                    ]
                )
            ).toEqual(['a'])
        }
    })

    it('skips concurrently removed rows and rejects invalid size estimates', () => {
        expect(selectRetentionBatch(['gone', 'present'], [{ id: 'present', payloadBytes: '0' }])).toEqual(['present'])
        expect(() => selectRetentionBatch(['a'], [{ id: 'a', payloadBytes: 'invalid' }])).toThrow(RangeError)
    })

    it('distinguishes statement timeout from user cancellation and connection failures', () => {
        const failure = (code: string, message: string) =>
            new QueryFailedError('DELETE', [], Object.assign(new Error(message), { code }))
        expect(isRetentionStatementTimeout(failure('57014', 'canceling statement due to statement timeout'))).toBe(true)
        expect(isRetentionStatementTimeout(failure('57014', 'canceling statement due to user request'))).toBe(false)
        expect(isRetentionStatementTimeout(failure('08006', 'connection failure'))).toBe(false)
        expect(isRetentionStatementTimeout(new Error('canceling statement due to statement timeout'))).toBe(false)
    })
})
