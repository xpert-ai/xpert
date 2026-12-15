import type { ILLMUsage, ModelUsagePricingSnapshot } from '@xpert-ai/contracts'

// Preserve callback ordering and propagate the first failure only after every independent sink has run.
export async function runUsageSteps(...steps: Array<() => unknown>): Promise<void> {
    const failures: unknown[] = []
    for (const step of steps) {
        try {
            await step()
        } catch (error) {
            failures.push(error)
        }
    }
    if (failures.length) throw failures[0]
}

// After inference the cost has already been incurred. Missing rules create a reviewable unpriced fact.
// Preflight pricing and model authorization must still fail normally.
export async function reportedPricing(
    resolve: () => ModelUsagePricingSnapshot | Promise<ModelUsagePricingSnapshot>
): Promise<ModelUsagePricingSnapshot> {
    try {
        return await resolve()
    } catch {
        return { capturedAt: new Date().toISOString(), rules: [] }
    }
}

// Strip the provider client and credentials before any observer or durable outbox sees the billing report.
export function tokenUsageFields(usage: ILLMUsage) {
    const { cacheReadInputTokens, cacheWriteInputTokens, reasoningTokens } = usage
    return {
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        tokenUsed: usage.totalTokens,
        priceUsed: usage.pricingStatus === 'unpriced' ? undefined : usage.totalPrice,
        currency: usage.currency,
        pricingStatus: usage.pricingStatus,
        priceAuthority: usage.priceAuthority,
        pricingBreakdown: usage.pricingBreakdown ? structuredClone(usage.pricingBreakdown) : undefined,
        tokenDetails: [cacheReadInputTokens, cacheWriteInputTokens, reasoningTokens].some((value) => value != null)
            ? { cacheReadInputTokens, cacheWriteInputTokens, reasoningTokens }
            : undefined
    }
}
