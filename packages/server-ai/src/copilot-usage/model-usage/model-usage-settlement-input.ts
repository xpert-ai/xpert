import { ModelUsagePricingSnapshot, ModelUsageReport } from '@xpert-ai/contracts'
import { InvalidConfigurationException } from '@xpert-ai/server-core'
import { environment } from '@xpert-ai/server-config'
import { createHash, createHmac } from 'node:crypto'
import { t } from 'i18next'
import type { MembershipPointLedger } from '../../membership/membership-point-ledger.entity'
import type { CopilotModelUsageRecordingScope, CopilotTokenUsageReport } from '../copilot-usage.types'
import type { ModelUsageBillingSnapshot } from './model-usage-delivery-receipt.entity'

export type FinalUsageReport =
    | { kind: 'token'; report: CopilotTokenUsageReport }
    | { kind: 'metrics'; report: ModelUsageReport; pricing: ModelUsagePricingSnapshot }

export function mismatch() {
    return new InvalidConfigurationException(
        t('server-ai:Error.ModelUsageDeliveryPayloadMismatch', {
            defaultValue: 'The model usage request was replayed with different billing data'
        })
    )
}

function canonicalJson(value: object) {
    const json = JSON.stringify(value, (_key, item: unknown) => {
        if (item && typeof item === 'object' && !Array.isArray(item))
            return Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        return item
    })
    return json
}

function fingerprint(value: object) {
    return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

// Unlike replay identity, integrity covers generated IDs, dates, conversion rates and the exact debit.
export function signUsageAdmission(snapshot: object): string {
    return createHmac('sha256', environment.secretsEncryptionKey)
        .update('model-usage-ingress:v1:')
        .update(canonicalJson(snapshot))
        .digest('hex')
}

export function settlementInput(
    input: CopilotModelUsageRecordingScope,
    entries: MembershipPointLedger[],
    source: FinalUsageReport
) {
    const {
        tenantId,
        organizationId,
        userId,
        copilotId,
        copilotOrganizationId,
        providerScopeId,
        provider,
        tokenLimit,
        xpertId,
        threadId,
        originId,
        originType,
        originExecutionId,
        modelAccess
    } = input
    const { model, modelType } = source.report
    if (
        !entries.length ||
        !tenantId ||
        !providerScopeId ||
        !provider ||
        !copilotId ||
        !userId ||
        !modelAccess?.allowed ||
        userId !== modelAccess.billableUserId ||
        modelAccess.modelType !== modelType ||
        modelAccess.copilotId !== copilotId ||
        modelAccess.provider !== provider ||
        (modelAccess.organizationId ?? null) !== (copilotOrganizationId ?? null) ||
        // Token callbacks may report the resolved provider alias instead of the configured endpoint.
        (source.kind === 'metrics' && modelAccess.copilotModelId !== model)
    )
        throw mismatch()
    const billing: ModelUsageBillingSnapshot = {
        tenantId,
        organizationId: organizationId ?? null,
        userId,
        copilotId,
        copilotOrganizationId: copilotOrganizationId ?? null,
        providerScopeId,
        provider,
        tokenLimit,
        xpertId,
        threadId,
        originId,
        originType,
        originExecutionId,
        modelAccess,
        metricKeys: entries.map((e) => e.metricKey).sort()
    }
    // Job callbacks may re-stamp recordedAt and capturedAt on redelivery. Never replace the original facts.
    const evidence =
        source.kind === 'metrics'
            ? {
                  operation: source.report.operation,
                  modality: source.report.modality,
                  toolName: source.report.toolName,
                  dimensions: source.report.pricingDimensions,
                  metrics: source.report.metrics,
                  rules: source.pricing.rules,
                  pricingDimensions: source.pricing.pricingDimensions
              }
            : { ...source.report, recordedAt: undefined, execution: entries[0].executionContext }
    const payloadFingerprint = fingerprint({
        billing: { ...billing, tokenLimit: undefined },
        kind: source.kind,
        model,
        modelType,
        evidence
    })
    return { billing, payloadFingerprint }
}

// Pre-upgrade LLM receipts contain only a token delivery hash. They can acknowledge an exact replay, never a new debit.
export function legacyTokenFingerprint(scope: CopilotModelUsageRecordingScope, report: CopilotTokenUsageReport) {
    return createHash('sha256')
        .update(
            JSON.stringify({
                tenantId: scope.tenantId,
                organizationId: scope.organizationId ?? null,
                billableUserId: scope.userId,
                xpertId: scope.xpertId ?? null,
                threadId: scope.threadId ?? null,
                copilotId: scope.copilotId,
                copilotOrganizationId: scope.copilotOrganizationId ?? null,
                provider: scope.provider,
                model: report.model,
                modelType: report.modelType ?? null,
                promptTokens: report.promptTokens ?? null,
                completionTokens: report.completionTokens ?? null,
                tokenUsed: report.totalTokens,
                priceUsed: report.priceAmount ?? null,
                currency: report.priceCurrency ?? null,
                pricingStatus: report.pricingStatus ?? null,
                priceAuthority: report.priceAuthority ?? null,
                pricingBreakdown: report.pricingBreakdown ?? null
            })
        )
        .digest('hex')
}
