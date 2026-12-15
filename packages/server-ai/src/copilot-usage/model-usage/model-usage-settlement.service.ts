// The receipt and the complete set of provider facts must commit together. Rollups use a locked receipt,
// debits use the immutable fact IDs, and completion acknowledges both to execution metering.
// Compensation never invokes a provider or re-resolves the request actor from ambient credentials.
import { Logger } from '@nestjs/common'
import { InjectQueue, Process, Processor } from '@nestjs/bull'
import type { Job, Queue } from 'bull'
import { InvalidConfigurationException } from '@xpert-ai/server-core'
import { InjectRepository } from '@nestjs/typeorm'
import { Interval } from '@nestjs/schedule'
import { MembershipLedgerSourceEnum, ModelUsageReportResult } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { EntityManager, IsNull, LessThanOrEqual, Not, Repository } from 'typeorm'
import {
    CopilotTokenUsageDeliveryService,
    type CopilotTokenUsageDeliveryResult
} from '../../copilot-user/copilot-token-usage-delivery.service'
import { ModelUsageLimitException } from './model-usage-acknowledgement'
import { acquireUsageSourceLock } from '../../membership/membership-locks'
import { MembershipPointLedger } from '../../membership/membership-point-ledger.entity'
import { MembershipService } from '../../membership/membership.service'
import type { CopilotModelUsageRecordingScope } from '../copilot-usage.types'
import {
    ModelUsageDeliveryReceipt,
    type ModelUsageBillingSnapshot,
    type ModelUsageDeliveryStatus,
    type ModelUsageReview
} from './model-usage-delivery-receipt.entity'
import {
    type FinalUsageReport,
    legacyTokenFingerprint,
    mismatch,
    signUsageAdmission,
    settlementInput
} from './model-usage-settlement-input'

export type ModelUsageSettlementResult = ModelUsageReportResult & {
    settlementStatus: ModelUsageDeliveryStatus | 'ignored'
    review?: ModelUsageReview[]
    delivery?: CopilotTokenUsageDeliveryResult
}
type RequestKey = Pick<ModelUsageDeliveryReceipt, 'tenantId' | 'providerScopeId' | 'requestId'>

export const USAGE_INGRESS_QUEUE = 'model-usage-ingress'
type SignedAdmission = UsageAdmission & { signature: string }
type UsageAdmission = {
    billing: ModelUsageBillingSnapshot
    payloadFingerprint: string
    legacyFingerprint?: string
    entries: MembershipPointLedger[]
}

@Processor(USAGE_INGRESS_QUEUE)
export class ModelUsageSettlementService {
    private readonly logger = new Logger(ModelUsageSettlementService.name)
    private retrying = false
    constructor(
        @InjectRepository(ModelUsageDeliveryReceipt) private readonly receipts: Repository<ModelUsageDeliveryReceipt>,
        private readonly delivery: CopilotTokenUsageDeliveryService,
        private readonly membership: MembershipService,
        @InjectQueue(USAGE_INGRESS_QUEUE) private readonly ingress?: Queue<SignedAdmission>
    ) {}

    private facts(manager: EntityManager, { tenantId, providerScopeId, requestId }: RequestKey) {
        return manager.find(MembershipPointLedger, {
            where: { tenantId, providerScopeId, requestId, revision: 1, source: MembershipLedgerSourceEnum.ModelUsage },
            order: { metricKey: 'ASC' }
        })
    }

    async record(
        scope: CopilotModelUsageRecordingScope,
        entries: MembershipPointLedger[],
        source: FinalUsageReport
    ): Promise<ModelUsageSettlementResult> {
        const { billing, payloadFingerprint } = settlementInput(scope, entries, source)
        const admission = {
            billing,
            payloadFingerprint,
            entries,
            legacyFingerprint: source.kind === 'token' ? legacyTokenFingerprint(billing, source.report) : undefined
        }
        const { row, facts, recorded } = await this.persist(admission).catch(async (error) => {
            // Only pre-receipt failures need a second transport. Never enqueue credentials or the provider request.
            if (this.ingress && !(error instanceof InvalidConfigurationException)) {
                await this.ingress.add(
                    { ...admission, signature: signUsageAdmission(admission) },
                    {
                        attempts: 12,
                        backoff: { type: 'exponential', delay: 5000 },
                        removeOnComplete: true
                    }
                )
            }
            throw error
        })
        const requestId = row.requestId
        const result = row.status !== 'pending' ? row : await this.settle(row, facts)
        if (result.membershipLimitExceeded)
            throw new ModelUsageLimitException(
                t('server-ai:Error.MembershipPointsLimitExceeded', {
                    defaultValue: 'Membership points limit exceeded.'
                }),
                result.status
            )
        return {
            requestId,
            recorded,
            settlementStatus: result.status,
            review: result.billing?.review,
            ledgerIds: facts.map((f) => f.id),
            delivery: {
                userTokenLimitExceeded: result.userTokenLimitExceeded,
                organizationTokenLimitExceeded: result.organizationTokenLimitExceeded
            }
        }
    }

    @Process()
    async recoverAdmission(job: Job<SignedAdmission>) {
        // Verify the serialized snapshot before hydration can drop fields or coerce numeric values.
        // Invalid or unsigned jobs remain in Bull's failed set for reconciliation, never auto-debited.
        try {
            const { signature, ...snapshot } = job.data
            if (!signature || !Array.isArray(snapshot.entries)) throw mismatch()
            snapshot.entries = snapshot.entries.map((entry) => ({
                ...entry,
                pointsDelta: restoreUsageDelta(entry.pointsDelta)
            }))
            if (signUsageAdmission(snapshot) !== signature) throw mismatch()
            const entries = snapshot.entries.map((entry) =>
                this.receipts.manager.create(MembershipPointLedger, {
                    ...entry,
                    recordedAt: new Date(entry.recordedAt),
                    chargedAt: new Date(entry.chargedAt)
                })
            )
            assertReceiptFacts({ ...snapshot.billing, requestId: entries[0]?.requestId }, snapshot.billing, entries)
            await this.persist({ ...snapshot, entries }, true)
        } catch (error) {
            if (error instanceof InvalidConfigurationException) job.discard?.()
            throw error
        }
    }

    private persist(admission: UsageAdmission, recovered = false) {
        const { billing, payloadFingerprint, legacyFingerprint, entries } = admission
        const { tenantId, providerScopeId } = billing
        const requestId = entries[0].requestId
        const key = { tenantId, providerScopeId, requestId }
        return this.receipts.manager.transaction(async (manager) => {
            await acquireUsageSourceLock(manager, tenantId, JSON.stringify(['model-usage', providerScopeId, requestId]))
            const previous = await manager.findOneBy(ModelUsageDeliveryReceipt, key)
            const existing = await this.facts(manager, key)
            if (previous) {
                const expected = previous.billing
                    ? payloadFingerprint
                    : previous.status === 'completed'
                      ? legacyFingerprint
                      : null
                if (!expected || previous.payloadFingerprint !== expected || existing.length !== entries.length)
                    throw mismatch()
                return { row: previous, facts: existing, recorded: false }
            }
            // Old facts without a receipt do not establish the original billing entitlement.
            if (existing.length) throw mismatch()
            // A later receipt failure reuses these same entries for Bull. PostgreSQL RETURNING
            // would otherwise overwrite numeric fields with strings even if the transaction rolls back.
            await manager
                .createQueryBuilder()
                .insert()
                .into(MembershipPointLedger)
                .values(entries)
                .updateEntity(false)
                .execute()
            const row = await manager.save(
                ModelUsageDeliveryReceipt,
                manager.create(ModelUsageDeliveryReceipt, {
                    ...key,
                    payloadFingerprint,
                    billing,
                    status: 'pending',
                    retryAt: new Date(Date.now() + (recovered ? 0 : 60_000))
                })
            )
            return { row, facts: await this.facts(manager, key), recorded: true }
        })
    }

    private async settle(receipt: ModelUsageDeliveryReceipt, entries: MembershipPointLedger[]) {
        const { billing, tenantId, providerScopeId, requestId } = receipt
        assertReceiptFacts(receipt, billing, entries)

        const row = await this.receipts.manager.transaction(async (manager) => {
            const locked = await manager.findOneOrFail(ModelUsageDeliveryReceipt, {
                where: { tenantId, providerScopeId, requestId },
                lock: { mode: 'pessimistic_write' }
            })
            if (locked.payloadFingerprint !== receipt.payloadFingerprint) throw mismatch()
            if (locked.status !== 'pending' || locked.userRollupDeliveredAt) return locked
            if (!entries.some((e) => e.unit === 'token' && e.totalTokens > 0)) return locked
            const limits = await this.delivery.deliver(manager, billing, entries)
            const now = new Date()
            Object.assign(locked, limits, { userRollupDeliveredAt: now, organizationRollupDeliveredAt: now })
            await manager.update(ModelUsageDeliveryReceipt, locked.id, {
                ...limits,
                userRollupDeliveredAt: now,
                organizationRollupDeliveredAt: now
            })
            return locked
        })
        if (row.status !== 'pending') return row
        let exceeded = false
        const review: ModelUsageReview[] = []
        for (const entry of entries) {
            if (entry.settlementAmount == null) {
                review.push({
                    metricKey: entry.metricKey,
                    reason:
                        entry.pricingStatus === 'priced' && entry.priceAmount > 0 ? 'missing_exchange_rate' : 'unpriced'
                })
                continue
            }
            if (entry.settlementAmount === 0) continue
            const sourceReference = 'model-usage-charge:' + entry.id
            const outcome = await this.membership.settleModelUsage({
                recordedAt: entry.recordedAt,
                actorId: entry.actorId,
                tenantId,
                organizationId: billing.organizationId,
                copilotOrganizationId: billing.copilotOrganizationId,
                userId: billing.userId,
                provider: billing.provider,
                model: entry.model,
                threadId: billing.threadId,
                xpertId: billing.xpertId,
                copilotId: billing.copilotId,
                tokenUsed: entry.totalTokens ?? 0,
                priceAmount: entry.priceAmount,
                priceCurrency: entry.priceCurrency,
                settlementAmount: entry.settlementAmount,
                settlementCurrency: entry.settlementCurrency,
                exchangeRate: entry.exchangeRate,
                sourceReference,
                usageHour: entry.usageHour ?? undefined,
                modelAccess: billing.modelAccess
            })
            if (outcome.status === 'review') review.push({ metricKey: entry.metricKey, reason: outcome.reason })
            else if (outcome.status !== 'exempt') exceeded ||= outcome.exceeded
        }
        const patch = {
            ...(review.length
                ? { status: 'review' as const, billing: { ...billing, review } }
                : { status: 'completed' as const, completedAt: new Date() }),
            retryAt: null,
            membershipLimitExceeded: exceeded
        }
        const result = await this.receipts.update({ id: row.id, status: 'pending' }, patch)
        if (!result.affected) return this.receipts.findOneByOrFail({ id: row.id })
        return { ...row, ...patch }
    }

    @Interval(30_000)
    async retryPending() {
        if (this.retrying) return
        this.retrying = true
        try {
            const pending = await this.receipts.find({
                where: { status: 'pending', billing: Not(IsNull()), retryAt: LessThanOrEqual(new Date()) },
                order: { retryAt: 'ASC' },
                take: 25
            })
            for (const row of pending) {
                const attempts = row.attempts + 1
                const claim = await this.receipts.update(
                    { id: row.id, status: 'pending', attempts: row.attempts },
                    {
                        attempts,
                        retryAt: new Date(Date.now() + Math.min(3600, 30 * 2 ** Math.min(attempts, 7)) * 1000)
                    }
                )
                if (!claim.affected) continue
                try {
                    await this.settle(row, await this.facts(this.receipts.manager, row))
                } catch {
                    this.logger.warn(
                        t('server-ai:Error.ModelUsageSettlementPending', {
                            id: row.id,
                            attempts,
                            defaultValue: 'Model usage settlement {{id}} is pending after {{attempts}} attempts.'
                        })
                    )
                }
            }
        } finally {
            this.retrying = false
        }
    }
}

// Older Bull jobs can contain the exact PostgreSQL numeric(28,10) representation of zero.
function restoreUsageDelta(value: unknown): 0 {
    if (value !== 0 && value !== '0.0000000000') throw mismatch()
    return 0
}

// Validate both serialized delivery jobs and stored facts before they can affect balances.
function assertReceiptFacts(
    { tenantId, providerScopeId, requestId }: RequestKey,
    billing: ModelUsageBillingSnapshot,
    entries: MembershipPointLedger[]
) {
    if (
        !billing ||
        !entries.length ||
        !tenantId ||
        !requestId ||
        !providerScopeId ||
        !billing.modelAccess?.allowed ||
        !billing.userId ||
        billing.userId !== billing.modelAccess?.billableUserId ||
        billing.tenantId !== tenantId ||
        billing.providerScopeId !== providerScopeId ||
        !Array.isArray(billing.metricKeys) ||
        entries.length !== billing.metricKeys.length ||
        new Set(entries.map((entry) => entry.metricKey)).size !== entries.length ||
        entries.some(
            (e) =>
                e.tenantId !== tenantId ||
                e.providerScopeId !== providerScopeId ||
                e.requestId !== requestId ||
                e.source !== MembershipLedgerSourceEnum.ModelUsage ||
                e.revision !== 1 ||
                e.pointsDelta !== 0 ||
                e.sourceReference != null ||
                !Number.isFinite(e.recordedAt?.getTime()) ||
                (e.settlementAmount != null && (!Number.isFinite(e.settlementAmount) || e.settlementAmount < 0)) ||
                e.userId !== billing.userId ||
                e.copilotId !== billing.copilotId ||
                e.provider !== billing.provider ||
                e.modelType !== billing.modelAccess.modelType ||
                e.model !== entries[0].model ||
                (e.runtimeOrganizationId ?? null) !== billing.organizationId ||
                !billing.metricKeys.includes(e.metricKey)
        )
    )
        throw mismatch()
}
