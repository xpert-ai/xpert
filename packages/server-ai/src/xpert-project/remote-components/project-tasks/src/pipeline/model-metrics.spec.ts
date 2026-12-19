import { modelShares, perDelivery, providerAsset, tokenParts, type Usage } from './model-metrics'

const usage: Usage = {
    scope: 'linked_native_llm_calls',
    requestedExecutions: 2,
    executionsWithRecords: 2,
    truncated: false,
    rejectedRecords: 0,
    calls: 10,
    inputTokens: 80,
    outputTokens: 20,
    totalTokens: 100,
    unpricedCalls: 0,
    chargedPoints: null,
    byModel: [
        { model: 'shared', provider: 'one', calls: 2, inputTokens: 74, outputTokens: 16, totalTokens: 90 },
        { model: 'shared', provider: 'two', calls: 8, inputTokens: 6, outputTokens: 4, totalTokens: 10 }
    ]
}

describe('Model usage charts', () => {
    it('keeps the provider identity for a shared model name and ranks by the selected measure', () => {
        const by = (key: 'totalTokens' | 'calls') =>
            modelShares(usage, key).map(({ model, share }) => [model.provider, share])
        expect(by('totalTokens')).toEqual([
            ['one', 0.9],
            ['two', 0.1]
        ])
        expect(by('calls')).toEqual([
            ['two', 0.8],
            ['one', 0.2]
        ])
        expect(usage.byModel[0].provider).toBe('one')
    })
    it('keeps the residual token count separate from the two reported components', () => {
        expect(tokenParts({ ...usage, outputTokens: 10 })).toEqual({ input: 0.8, output: 0.1, other: 10 })
        expect(tokenParts(usage)).toEqual({ input: 0.8, output: 0.2, other: 0 })
    })
    it('does not draw a breakdown or ratio with missing, inconsistent or zero totals', () => {
        for (const totalTokens of [null, 0, 10]) {
            const record = { ...usage, totalTokens }
            expect(tokenParts(record)).toBeNull()
            expect(modelShares(record, 'totalTokens')[0].share).toBeNull()
        }
        expect(tokenParts({ ...usage, inputTokens: null })).toBeNull()
        expect(tokenParts({ ...usage, outputTokens: null })).toBeNull()
        expect(modelShares({ ...usage, calls: 0 }, 'calls')[0].share).toBeNull()
    })
    it('counts only the reported amount, without treating missing model usage as zero', () => {
        const rows = modelShares(
            { ...usage, byModel: [{ ...usage.byModel[0], totalTokens: null }, usage.byModel[1]] },
            'totalTokens'
        )
        expect(rows[0].share).toBe(0.1)
        expect(rows[1].share).toBeNull()
    })
    it('only averages delivered usage with a complete ledger and a known denominator', () => {
        expect(perDelivery(usage, 4)).toBe(25)
        expect(perDelivery(usage, 0)).toBeNull()
        for (const fields of [
            { executionsWithRecords: 1 },
            { truncated: true },
            { rejectedRecords: 1 },
            { totalTokens: null },
            { calls: 0 }
        ]) {
            expect(perDelivery({ ...usage, ...fields }, 2)).toBeNull()
        }
    })
})

describe('Model provider assets', () => {
    const origin = 'https://xpert.example'
    it('uses the current host and encodes the provider as one localized asset segment', () => {
        expect(providerAsset(origin, 'tongyi', 'zh-CN')).toBe(
            origin + '/api/ai-model/provider/tongyi/icon_small/zh_Hans'
        )
        expect(providerAsset(origin, 'one #2', 'en-US', true)).toBe(
            origin + '/api/ai-model/provider/one%20%232/icon_large/en_US'
        )
    })
    it('uses the fallback for a missing host or an invalid provider key', () => {
        for (const provider of ['', '.', '..', 'foo/bar', 'foo\\bar']) {
            expect(providerAsset(origin, provider, 'en')).toBeUndefined()
        }
        expect(providerAsset('', 'one', 'en')).toBeUndefined()
    })
})
