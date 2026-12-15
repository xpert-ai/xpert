import { omit } from '@xpert-ai/server-common'
import type { CopilotTokenRecordCommand } from '../../copilot-user/commands/token-record.command'
import type { KnowledgeWikiModelInvocation } from './entities'

type TokenRecord = CopilotTokenRecordCommand['input']
export type WikiBillingReport = Omit<TokenRecord, 'recordedAt' | 'copilot' | 'execution' | 'executionModel'> & {
    recordedAt: string
}

// A Wiki invocation can produce more than one provider run. Repeated callbacks for a run are not additive.
export class WikiBillingCapture {
    private readonly runs = new Map<string, WikiBillingReport>()

    capture(input: TokenRecord) {
        if (!input.tokenUsed || input.tokenUsed <= 0 || this.runs.has(input.requestId)) return
        const report = omit(input, 'copilot', 'execution', 'executionModel')
        this.runs.set(input.requestId, structuredClone({ ...report, recordedAt: input.recordedAt?.toISOString() }))
    }

    snapshot(invocation: KnowledgeWikiModelInvocation): KnowledgeWikiModelInvocation['tokenUsage'] {
        const reports = [...this.runs.values()]
        return {
            estimatedTokens: invocation.tokenUsage?.estimatedTokens,
            inputTokens: reports.reduce((total, r) => total + (r.promptTokens ?? 0), 0),
            outputTokens: reports.reduce((total, r) => total + (r.completionTokens ?? 0), 0),
            totalTokens: reports.reduce((total, r) => total + r.tokenUsed, 0),
            reports
        }
    }
}

// Never fall back to current model configuration or the ambient user for historic, incomplete snapshots.
export function wikiBillingInputs(invocation: KnowledgeWikiModelInvocation): TokenRecord[] | null {
    const usage = invocation.tokenUsage
    if (!usage?.totalTokens) return null
    const reports = usage.reports
    if (
        !Array.isArray(reports) ||
        !reports.length ||
        reports.reduce((total, r) => total + r.tokenUsed, 0) !== usage.totalTokens ||
        new Set(reports.map((r) => r.requestId)).size !== reports.length ||
        reports.some(
            (r) =>
                !r.requestId ||
                'copilot' in r ||
                'execution' in r ||
                'executionModel' in r ||
                !Number.isFinite(Date.parse(r.recordedAt)) ||
                !r.source?.modelProvider?.id ||
                !r.modelAccess?.allowed ||
                !r.modelAccess.billableUserId ||
                r.modelAccess.copilotId !== r.source.id ||
                r.tenantId !== invocation.tenantId ||
                (r.organizationId ?? null) !== (invocation.organizationId ?? null) ||
                r.userId !== invocation.billingPrincipalId ||
                !r.model ||
                !Number.isSafeInteger(r.tokenUsed) ||
                r.tokenUsed <= 0
        )
    )
        return null
    return reports.map((report, index) => ({
        ...report,
        recordedAt: new Date(report.recordedAt),
        requestId: index === 0 ? invocation.requestId : invocation.requestId + ':' + index
    }))
}
