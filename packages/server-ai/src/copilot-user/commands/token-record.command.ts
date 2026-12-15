import { randomUUID } from 'node:crypto'
import {
    AiModelTypeEnum,
    ModelExecutionUsageContext,
    ModelExecutionModel,
    TTokenUsage,
    ICopilot,
    IModelAccessResolution,
    LLMPriceAuthority,
    LLMPriceBreakdownItem,
    ModelUsagePricingStatus
} from '@xpert-ai/contracts'
import { ICommand } from '@nestjs/cqrs'

export class CopilotTokenRecordCommand implements ICommand {
    static readonly type = '[Copilot] Record Token'

    constructor(
        public readonly input: {
            execution?: ModelExecutionUsageContext
            executionModel?: ModelExecutionModel
            source?: ReturnType<typeof captureTokenSource>
            tokenDetails?: Pick<TTokenUsage, 'cacheReadInputTokens' | 'cacheWriteInputTokens' | 'reasoningTokens'>
            tenantId: string
            requestId: string
            recordedAt?: Date
            organizationId?: string
            userId: string
            xpertId?: string
            threadId?: string
            /** Trusted native execution identity; never supplied by an HTTP usage body. */
            originExecutionId?: string
            copilotId?: string
            copilot?: ICopilot
            model?: string
            modelType?: AiModelTypeEnum
            modelAccess?: IModelAccessResolution
            promptTokens?: number
            completionTokens?: number
            tokenUsed?: number
            priceUsed?: number
            currency?: string
            pricingStatus?: ModelUsagePricingStatus
            priceAuthority?: LLMPriceAuthority
            pricingBreakdown?: LLMPriceBreakdownItem[]
        }
    ) {}
}

// Capture only billing identifiers. The provider connection also holds secrets and can change during a run.
export function captureTokenSource(copilot: ICopilot) {
    return Object.freeze({
        id: copilot.id,
        organizationId: copilot.organizationId ?? null,
        tokenBalance: copilot.tokenBalance,
        modelProvider: Object.freeze({
            id: copilot.modelProvider.id ?? copilot.id,
            providerName: copilot.modelProvider.providerName
        })
    })
}

// SDK callbacks normally carry their run ID. Legacy callbacks can be replayed by object identity only.
export function tokenReportIds() {
    const ids = new WeakMap<object, string>()
    return (event: { requestId?: string; usage?: object }) => {
        const supplied = event.requestId?.trim()
        if (supplied) return supplied
        const key = event.usage ?? event
        const id = ids.get(key) ?? randomUUID()
        ids.set(key, id)
        return id
    }
}
