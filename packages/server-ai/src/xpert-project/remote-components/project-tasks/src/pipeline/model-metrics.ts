import type { PipelineGraph } from './bridge'

export type Usage = NonNullable<NonNullable<PipelineGraph['statistics']>['modelUsage']>
export type UsageModel = Usage['byModel'][number]
export type UsageMeasure = 'totalTokens' | 'calls'

export function providerAsset(origin: string, provider: string, locale: string, large = false) {
    // Assets are public on the current Xpert host. Treat the ledger key as one path segment.
    if (!/^https?:\/\//.test(origin) || !provider || provider === '.' || provider === '..' || /[\\/]/.test(provider))
        return undefined
    const lang = locale.startsWith('zh') ? 'zh_Hans' : 'en_US'
    return new URL(
        '/api/ai-model/provider/' +
            encodeURIComponent(provider) +
            '/' +
            (large ? 'icon_large' : 'icon_small') +
            '/' +
            lang,
        origin
    ).href
}

export function tokenParts(usage: Pick<Usage, 'totalTokens' | 'inputTokens' | 'outputTokens'>) {
    const { totalTokens: total, inputTokens: input, outputTokens: output } = usage
    if (!total || input == null || output == null || input + output > total) return null
    return { input: input / total, output: output / total, other: total - input - output }
}
export function modelShares(usage: Usage, measure: UsageMeasure) {
    const total = usage[measure]
    return usage.byModel
        .map((model) => {
            const amount = model[measure]
            const share = total && amount != null && amount <= total ? amount / total : null
            return { model, amount, share }
        })
        .sort(
            (a, b) =>
                (b.amount ?? -1) - (a.amount ?? -1) ||
                a.model.provider.localeCompare(b.model.provider) ||
                a.model.model.localeCompare(b.model.model)
        )
}
export function perDelivery(usage: Usage, count: number) {
    if (
        count <= 0 ||
        !usage.calls ||
        usage.totalTokens == null ||
        usage.truncated ||
        usage.rejectedRecords ||
        usage.requestedExecutions !== usage.executionsWithRecords
    )
        return null
    return usage.totalTokens / count
}
