import { consumptionScope, membershipChanged, settleConsumption, postConsumption } from './managed-consumption'
import { Injectable } from '@nestjs/common'
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm'
import {
    IModelAccessResolution,
    MembershipLedgerSourceEnum,
    ModelAccessSourceEnum,
    ModelGatewayUsageChannelEnum
} from '@xpert-ai/contracts'
import { DataSource, EntityManager, Repository } from 'typeorm'
import { ExceedingLimitException } from '../../core/errors'
import { formatInUTC0 } from '../../shared/utils'
import { MembershipAccessService } from './membership-access.service'
import { MembershipLifecycleService } from '../periods/membership-lifecycle.service'
import { acquireGatewayRequestLock, acquirePersonalPointsLock, acquireUsageSourceLock } from '../membership-locks'
import { MembershipPointLedger } from '../membership-point-ledger.entity'
import { MembershipPolicyService } from '../members/membership-policy.service'
import { MembershipRecordsService } from '../members/membership-records.service'
import { assertModelAllowed, resolveModelMultiplier } from '../plans/membership-rules'
import {
    applyScopeFilter,
    applySettlementMultiplier,
    assertCopilotScopeMatches,
    billingLedgerFields,
    calculatePointsFromCny,
    cnyFromPoints,
    getMembershipPointsRemaining,
    hydrateMembershipPlanSnapshot,
    nonNegativeBillingAmount,
    rateLimitStart,
    toNumber,
    translateMembershipError,
    USAGE_HOUR_FORMAT
} from '../membership-utils'
import {
    MembershipWithPlan,
    ConsumptionEntitlement,
    ModelDebitResult,
    NumericRaw,
    RecordGatewayUsageInput,
    RecordGatewayUsageResult,
    RecordUsageInput
} from '../membership.types'
import { UserMembership } from '../user-membership.entity'

@Injectable()
export class MembershipBillingService {
    constructor(
        private readonly policy: MembershipPolicyService,
        private readonly access: MembershipAccessService,
        private readonly records: MembershipRecordsService,
        private readonly lifecycle: MembershipLifecycleService,
        @InjectDataSource()
        private readonly dataSource: DataSource,
        @InjectRepository(MembershipPointLedger)
        private readonly ledgerRepository: Repository<MembershipPointLedger>
    ) {}

    async resolveConsumptionEntitlement(input: {
        tenantId: string
        userId: string
        organizationId: string | null
        ownerOrganizationId: string | null
        provider: string
        model: string
    }): Promise<ConsumptionEntitlement | null> {
        const { tenantId, userId, organizationId, ownerOrganizationId, provider, model } = input
        const enabled = (id: string | null) =>
            this.policy.isMembershipPlanEnabledForScope({ tenantId, organizationId: id })
        if (ownerOrganizationId && ownerOrganizationId !== organizationId)
            throw new ExceedingLimitException(
                translateMembershipError(
                    'server-ai:Error.ConsumptionScopeMismatch',
                    'The resource belongs to another organization.'
                )
            )
        const organizationEnabled = !!organizationId && (await enabled(organizationId))
        const ownerEnabled = ownerOrganizationId ? organizationEnabled : await enabled(null)
        if (!ownerEnabled && !organizationEnabled) return null
        // An unrelated organization plan cannot impose membership on an unmetered tenant resource.
        const organization = organizationEnabled
            ? await this.lifecycle.findUsableMembership(tenantId, organizationId, userId)
            : null
        const scope = consumptionScope(
            ownerOrganizationId,
            ownerEnabled,
            organizationId,
            organization?.plan.catalogSourcePlanId
        )
        if (!scope) return null
        if (!(await this.policy.hasMembershipUsePermission(tenantId, userId))) {
            throw new ExceedingLimitException(
                translateMembershipError(
                    'server-ai:Error.ConsumptionPermissionRequired',
                    'Membership access is required for this resource.'
                )
            )
        }
        const membership = scope.organizationId
            ? organization
            : await this.lifecycle.findUsableMembership(tenantId, null, userId)
        if (!membership) {
            throw new ExceedingLimitException(
                translateMembershipError(
                    'server-ai:Error.ConsumptionMembershipRequired',
                    'An active membership is required for this resource.'
                )
            )
        }
        return this.pinMembership(membership, organizationId, { allowPersonalPoints: false, provider, model })
    }

    private async pinMembership(
        membership: MembershipWithPlan,
        runtimeOrganizationId: string | null,
        policy:
            | { allowPersonalPoints: false; provider: string; model: string }
            | { allowPersonalPoints: true; multiplier: number }
    ): Promise<ConsumptionEntitlement> {
        const { tenantId, userId } = membership
        const cnyPerPoint = await this.records.resolveTenantCnyPerPoint(tenantId)
        return this.dataSource.transaction(async (manager) => {
            const locked = await this.records.findActiveMembershipForUpdate(
                tenantId,
                membership.organizationId ?? null,
                userId,
                manager
            )
            if (
                !locked ||
                locked.id !== membership.id ||
                locked.planId !== membership.planId ||
                locked.currentPeriodStart.getTime() !== membership.currentPeriodStart.getTime()
            )
                throw membershipChanged()
            const admitted = hydrateMembershipPlanSnapshot(locked)
            const multiplier =
                policy.allowPersonalPoints === true
                    ? policy.multiplier
                    : resolveModelMultiplier(admitted.plan, policy.provider, policy.model)
            if (policy.allowPersonalPoints === false && multiplier > 0) {
                if (getMembershipPointsRemaining(admitted) === 0) {
                    throw pointsExceeded()
                }
                await this.assertRateLimits(admitted, policy.provider, policy.model, manager)
            }
            const period = await this.lifecycle.ensureCurrentPeriodRecord(admitted, manager)
            if (
                period.planId !== admitted.planId ||
                period.periodStart.getTime() !== admitted.currentPeriodStart.getTime()
            )
                throw membershipChanged()
            return {
                membershipPeriodId: period.id,
                periodStart: period.periodStart.toISOString(),
                runtimeOrganizationId,
                cnyPerPoint,
                membershipId: membership.id,
                planId: membership.planId,
                organizationId: membership.organizationId ?? null,
                multiplier,
                allowPersonalPoints: policy.allowPersonalPoints
            }
        })
    }

    async assertCanUse(
        input: Pick<
            RecordUsageInput,
            | 'tenantId'
            | 'organizationId'
            | 'copilotOrganizationId'
            | 'userId'
            | 'xpertId'
            | 'copilotId'
            | 'provider'
            | 'model'
        >,
        modelAccess?: IModelAccessResolution
    ): Promise<ConsumptionEntitlement | undefined> {
        if (modelAccess?.accessSource === ModelAccessSourceEnum.Direct) {
            return
        }
        if (
            !(await this.policy.isMembershipAccessEnabled({
                tenantId: input.tenantId,
                organizationId: input.organizationId
            }))
        ) {
            if (modelAccess) throw membershipChanged()
            return
        }
        const access = await this.access.findModelAccessWithOrganizationSelfHeal({
            tenantId: input.tenantId,
            organizationId: input.organizationId,
            copilotOrganizationId: input.copilotOrganizationId,
            userId: modelAccess?.billableUserId ?? input.userId,
            xpertId: modelAccess ? undefined : input.xpertId
        })
        if (!access) {
            throw new ExceedingLimitException(
                translateMembershipError(
                    'server-ai:Error.MembershipPlanRequired',
                    'Membership plan is required to use Copilot models.'
                )
            )
        }
        if (modelAccess?.accessSource !== ModelAccessSourceEnum.Grant) {
            assertCopilotScopeMatches(access, input.copilotOrganizationId)
            assertModelAllowed(
                access.membership.plan,
                input.provider,
                input.model,
                modelAccess?.copilotId ?? input.copilotId,
                modelAccess?.modelType
            )
        }

        const pointsRemaining = getMembershipPointsRemaining(access.membership)
        if (pointsRemaining !== null && pointsRemaining <= 0) {
            const personalPointsBalance = await this.records.getPersonalPointsBalance(
                input.tenantId,
                access.membership.userId
            )
            if (personalPointsBalance <= 0) {
                throw pointsExceeded()
            }
        }
        await this.assertRateLimits(
            access.membership,
            modelAccess?.accessSource === ModelAccessSourceEnum.Grant ? undefined : input.provider,
            modelAccess?.accessSource === ModelAccessSourceEnum.Grant ? undefined : input.model
        )
        if (!modelAccess) return
        const { membership } = access
        if (modelAccess.planId && modelAccess.planId !== membership.planId) throw membershipChanged()
        const multiplier =
            modelAccess.multiplier ?? resolveModelMultiplier(membership.plan, input.provider, input.model)
        const runtimeOrganizationId = input.organizationId ?? null
        if (access.personalPointsOnly) {
            return {
                personalPointsOnly: true,
                allowPersonalPoints: true,
                organizationId: access.organizationId,
                runtimeOrganizationId,
                planId: membership.planId,
                multiplier,
                cnyPerPoint: await this.records.resolveTenantCnyPerPoint(input.tenantId)
            }
        }
        return this.pinMembership(membership, runtimeOrganizationId, { allowPersonalPoints: true, multiplier })
    }

    // Receipt delivery must never select a new plan or reinterpret a past charge using today's feature flags.
    async settleModelUsage(input: RecordUsageInput & { sourceReference: string }): Promise<ModelDebitResult> {
        const { tenantId, sourceReference, modelAccess } = input
        if (modelAccess?.accessSource === ModelAccessSourceEnum.Direct) return { status: 'exempt', reason: 'direct' }
        const entitlement = modelAccess?.entitlement
        const amount = nonNegativeBillingAmount(input.settlementAmount)
        if (!sourceReference || !amount) throw membershipChanged()
        return this.dataSource.transaction(async (manager): Promise<ModelDebitResult> => {
            await acquireUsageSourceLock(manager, tenantId, sourceReference)
            const existing = await manager
                .getRepository(MembershipPointLedger)
                .findOne({ where: { tenantId, sourceReference } })
            if (
                existing &&
                (existing.userId !== input.userId ||
                    (existing.source !== MembershipLedgerSourceEnum.Usage &&
                        existing.source !== MembershipLedgerSourceEnum.PersonalUsage))
            )
                throw membershipChanged()
            if (!existing && !entitlement) return { status: 'review', reason: 'missing_entitlement' }
            const ledger =
                existing ??
                (await settleConsumption(
                    manager,
                    this.records,
                    input,
                    entitlement,
                    amount,
                    Math.max(0, Math.trunc(input.tokenUsed ?? 0))
                ))
            if (!ledger?.id) throw membershipChanged()
            return {
                status: existing ? 'already_charged' : 'charged',
                ledger,
                exceeded: entitlement?.allowPersonalPoints !== false && Number(ledger.excessPoints ?? 0) > 0
            }
        })
    }

    // Compatibility entry point for immediate, non-receipt usage. Replays always use the pinned path.
    async recordUsage(input: RecordUsageInput): Promise<MembershipPointLedger | null> {
        const tokenUsed = Math.max(0, Math.trunc(input.tokenUsed ?? 0))
        const settlementAmount = nonNegativeBillingAmount(input.settlementAmount)
        if (!settlementAmount) {
            return null
        }
        if (input.modelAccess?.accessSource === ModelAccessSourceEnum.Direct) return null
        if (input.modelAccess && input.sourceReference) {
            const result = await this.settleModelUsage({ ...input, sourceReference: input.sourceReference })
            if (result.status === 'review') throw membershipChanged()
            if (result.status === 'exempt') return null
            if (result.exceeded) throw pointsExceeded()
            return result.ledger
        }
        if (input.modelAccess?.entitlement) throw membershipChanged()
        if (
            !(await this.policy.isMembershipAccessEnabled({
                tenantId: input.tenantId,
                organizationId: input.organizationId
            }))
        )
            return null
        const cnyPerPoint = await this.records.resolveTenantCnyPerPoint(input.tenantId)
        const ledger = await this.dataSource.transaction(async (manager) => {
            if (input.sourceReference) {
                await acquireUsageSourceLock(manager, input.tenantId, input.sourceReference)
                const existing = await manager.getRepository(MembershipPointLedger).findOne({
                    where: { tenantId: input.tenantId, sourceReference: input.sourceReference }
                })
                if (existing) return existing
            }
            const access = await this.access.findModelAccessWithOrganizationSelfHeal(
                {
                    tenantId: input.tenantId,
                    organizationId: input.organizationId,
                    copilotOrganizationId: input.copilotOrganizationId,
                    userId: input.modelAccess?.billableUserId ?? input.userId,
                    xpertId: input.modelAccess ? undefined : input.xpertId
                },
                manager,
                true
            )
            if (!access) {
                throw new ExceedingLimitException(
                    translateMembershipError(
                        'server-ai:Error.MembershipPlanRequired',
                        'Membership plan is required to use Copilot models.'
                    )
                )
            }
            if (input.modelAccess?.accessSource !== ModelAccessSourceEnum.Grant) {
                assertCopilotScopeMatches(access, input.copilotOrganizationId)
                assertModelAllowed(
                    access.membership.plan,
                    input.provider,
                    input.model,
                    input.copilotId,
                    input.modelAccess?.modelType
                )
            }

            const { membership, organizationId } = access
            const billableUserId = membership.userId
            const settlementMultiplier =
                input.modelAccess?.multiplier ?? resolveModelMultiplier(membership.plan, input.provider, input.model)
            const billableSettlementAmount = applySettlementMultiplier(settlementAmount, settlementMultiplier)
            const pointsUsed = calculatePointsFromCny(billableSettlementAmount, cnyPerPoint)
            const remaining = getMembershipPointsRemaining(membership)
            const charged = access.personalPointsOnly
                ? 0
                : remaining === null
                  ? pointsUsed
                  : Math.min(pointsUsed, remaining)
            if (!access.personalPointsOnly) {
                membership.pointsUsed = (membership.pointsUsed ?? 0) + charged
                const saved = await manager.getRepository(UserMembership).save(membership)
                await this.lifecycle.synchronizeCurrentPeriodProjection(hydrateMembershipPlanSnapshot(saved), manager)
            }
            return postConsumption(
                manager,
                this.records,
                { ...input, userId: billableUserId },
                {
                    membershipId: access.personalPointsOnly ? null : membership.id,
                    organizationId,
                    planId: membership.planId,
                    allowPersonalPoints: true,
                    cnyPerPoint
                },
                pointsUsed,
                charged,
                tokenUsed
            )
        })
        if (Number(ledger.excessPoints ?? 0) > 0) throw pointsExceeded()
        return ledger
    }

    async recordGatewayUsage(input: RecordGatewayUsageInput): Promise<RecordGatewayUsageResult> {
        const tokenUsed = Math.max(0, Math.trunc(input.tokenUsed ?? 0))
        const settlementAmount = nonNegativeBillingAmount(input.settlementAmount)
        if (!settlementAmount) {
            return { chargedPoints: 0, excessPoints: 0, ledger: null }
        }
        const sourceReference = `model-gateway:${input.gatewayRequestId}`
        const cnyPerPoint = await this.records.resolveTenantCnyPerPoint(input.tenantId)

        return this.dataSource.transaction(async (manager) => {
            await acquireGatewayRequestLock(manager, input.tenantId, input.gatewayRequestId)
            const existing = await manager.getRepository(MembershipPointLedger).find({
                where: {
                    tenantId: input.tenantId,
                    gatewayRequestId: input.gatewayRequestId
                },
                order: { createdAt: 'ASC' }
            })
            if (existing.length) {
                const chargedPoints = existing.reduce(
                    (total, item) =>
                        total +
                        Math.max(
                            0,
                            Number(
                                item.chargedPoints === null || item.chargedPoints === undefined
                                    ? -item.pointsDelta
                                    : item.chargedPoints
                            )
                        ),
                    0
                )
                return {
                    chargedPoints,
                    excessPoints: Math.max(...existing.map((item) => Number(item.excessPoints ?? 0)), 0),
                    ledger: existing[0]
                }
            }

            const access = await this.access.findModelAccessWithOrganizationSelfHeal(
                {
                    tenantId: input.tenantId,
                    organizationId: input.organizationId,
                    copilotOrganizationId: input.copilotOrganizationId,
                    userId: input.modelAccess.billableUserId,
                    xpertId: undefined
                },
                manager,
                true
            )
            const billableSettlementAmount = applySettlementMultiplier(settlementAmount, input.modelAccess.multiplier)
            const pointsUsed = calculatePointsFromCny(billableSettlementAmount, cnyPerPoint)
            const billingFields = billingLedgerFields(input, billableSettlementAmount)
            if (!access) {
                const ledger = await this.records.createLedger(manager, {
                    tenantId: input.tenantId,
                    userId: input.modelAccess.billableUserId,
                    membershipId: null,
                    planId: null,
                    source: MembershipLedgerSourceEnum.PersonalUsage,
                    pointsDelta: 0,
                    tokenUsed,
                    provider: input.provider,
                    model: input.model,
                    organizationId: null,
                    runtimeOrganizationId: null,
                    copilotId: input.copilotId,
                    usageHour: input.usageHour ?? formatInUTC0(new Date(), USAGE_HOUR_FORMAT),
                    sourceReference,
                    accessSource: ModelAccessSourceEnum.Grant,
                    modelGrantId: input.modelAccess.grantId,
                    usageChannel: ModelGatewayUsageChannelEnum.ExternalApi,
                    gatewayRequestId: input.gatewayRequestId,
                    gatewayApiKeyId: input.gatewayApiKeyId,
                    chargedPoints: 0,
                    excessPoints: pointsUsed,
                    ...billingFields
                })
                return { chargedPoints: 0, excessPoints: pointsUsed, ledger }
            }

            const { membership, organizationId } = access
            const billableUserId = membership.userId
            let membershipPointsUsed = 0
            let personalPointsUsed = 0

            if (access.personalPointsOnly) {
                await acquirePersonalPointsLock(manager, input.tenantId, billableUserId)
                const personalBalance = await this.records.getPersonalPointsBalance(
                    input.tenantId,
                    billableUserId,
                    manager
                )
                personalPointsUsed = Math.min(pointsUsed, personalBalance)
            } else {
                const membershipPointsRemaining = getMembershipPointsRemaining(membership)
                membershipPointsUsed =
                    membershipPointsRemaining === null ? pointsUsed : Math.min(pointsUsed, membershipPointsRemaining)
                const remaining = pointsUsed - membershipPointsUsed
                if (remaining > 0) {
                    await acquirePersonalPointsLock(manager, input.tenantId, billableUserId)
                    const personalBalance = await this.records.getPersonalPointsBalance(
                        input.tenantId,
                        billableUserId,
                        manager
                    )
                    personalPointsUsed = Math.min(remaining, personalBalance)
                }
                membership.pointsUsed = (membership.pointsUsed ?? 0) + membershipPointsUsed
                const saved = await manager.getRepository(UserMembership).save(membership)
                await this.lifecycle.synchronizeCurrentPeriodProjection(hydrateMembershipPlanSnapshot(saved), manager)
            }

            const chargedPoints = membershipPointsUsed + personalPointsUsed
            const excessPoints = Math.max(0, pointsUsed - chargedPoints)
            const common = {
                tenantId: input.tenantId,
                userId: billableUserId,
                provider: input.provider,
                model: input.model,
                organizationId,
                runtimeOrganizationId: null,
                copilotId: input.copilotId,
                usageHour: input.usageHour ?? formatInUTC0(new Date(), USAGE_HOUR_FORMAT),
                accessSource: ModelAccessSourceEnum.Grant,
                modelGrantId: input.modelAccess.grantId,
                usageChannel: ModelGatewayUsageChannelEnum.ExternalApi,
                gatewayRequestId: input.gatewayRequestId,
                gatewayApiKeyId: input.gatewayApiKeyId,
                excessPoints,
                settlementCurrency: input.settlementCurrency ?? 'CNY',
                exchangeRate: input.exchangeRate
            }
            const ledger = await this.records.createLedger(manager, {
                ...common,
                membershipId: access.personalPointsOnly ? null : membership.id,
                planId: membership.planId,
                source: access.personalPointsOnly
                    ? MembershipLedgerSourceEnum.PersonalUsage
                    : MembershipLedgerSourceEnum.Usage,
                pointsDelta: -(access.personalPointsOnly ? personalPointsUsed : membershipPointsUsed),
                tokenUsed,
                chargedPoints: access.personalPointsOnly ? personalPointsUsed : membershipPointsUsed,
                sourceReference,
                priceAmount: input.priceAmount,
                priceCurrency: input.priceCurrency,
                settlementAmount: cnyFromPoints(
                    access.personalPointsOnly ? personalPointsUsed : membershipPointsUsed,
                    cnyPerPoint
                )
            })
            if (personalPointsUsed > 0 && !access.personalPointsOnly) {
                await this.records.createLedger(manager, {
                    ...common,
                    membershipId: null,
                    planId: null,
                    source: MembershipLedgerSourceEnum.PersonalUsage,
                    pointsDelta: -personalPointsUsed,
                    tokenUsed: 0,
                    chargedPoints: personalPointsUsed,
                    excessPoints: 0,
                    sourceReference: `${sourceReference}:personal`,
                    settlementAmount: cnyFromPoints(personalPointsUsed, cnyPerPoint)
                })
            }
            return { chargedPoints, excessPoints, ledger }
        })
    }

    async assertRateLimits(membership: MembershipWithPlan, provider?: string, model?: string, manager?: EntityManager) {
        const limits = (membership.plan.rateLimits ?? []).filter((limit) => {
            const providerMatches = !limit.provider || limit.provider === provider
            const modelMatches = !limit.model || limit.model === model || limit.model === '*'
            return providerMatches && modelMatches
        })

        for (const limit of limits) {
            const start = rateLimitStart(limit.period, membership.currentPeriodStart)
            const qb = (manager?.getRepository(MembershipPointLedger) ?? this.ledgerRepository)
                .createQueryBuilder('ledger')
                .select('COALESCE(SUM(ABS(ledger.pointsDelta)), 0)', 'pointsUsed')
                .where('ledger.tenantId = :tenantId', { tenantId: membership.tenantId })
                .andWhere('ledger.userId = :userId', { userId: membership.userId })
                .andWhere('ledger.source IN (:...sources)', {
                    sources: [MembershipLedgerSourceEnum.Usage, MembershipLedgerSourceEnum.PersonalUsage]
                })
                .andWhere('COALESCE(ledger.recordedAt, ledger.createdAt) >= :start', { start })
                .andWhere(limit.provider ? 'ledger.provider = :provider' : '1=1', { provider: limit.provider })
                .andWhere(limit.model && limit.model !== '*' ? 'ledger.model = :model' : '1=1', { model: limit.model })
            applyScopeFilter(qb, 'ledger.organizationId', membership.organizationId ?? null)
            const row = await qb.getRawOne<NumericRaw>()
            if (toNumber(row?.pointsUsed) >= limit.pointLimit) {
                throw new ExceedingLimitException('Membership rate limit exceeded.')
            }
        }
    }
}

function pointsExceeded() {
    return new ExceedingLimitException(
        translateMembershipError('server-ai:Error.MembershipPointsLimitExceeded', 'Membership points limit exceeded.')
    )
}
