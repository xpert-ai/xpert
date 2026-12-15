import {
    AiModelTypeEnum,
    MembershipLedgerSourceEnum,
    MembershipPeriodStatusEnum,
    ModelAccessSourceEnum
} from '@xpert-ai/contracts'
import { acquirePersonalPointsLock } from '../membership-locks'
import { EntityManager, IsNull } from 'typeorm'
import { ExceedingLimitException } from '../../core/errors'
import { MembershipPeriod } from '../membership-period.entity'
import { UserMembership } from '../user-membership.entity'
import { MembershipRecordsService } from '../members/membership-records.service'
import { ConsumptionEntitlement, RecordUsageInput } from '../membership.types'
import {
    applySettlementMultiplier,
    billingLedgerFields,
    calculatePointsFromCny,
    cnyFromPoints,
    translateMembershipError,
    USAGE_HOUR_FORMAT
} from '../membership-utils'
import { formatInUTC0 } from '../../shared/utils'

/** Select a payer independently of admission, quota checks and the model allowlist. */
export function consumptionScope(
    ownerOrganizationId: string | null,
    ownerEnabled: boolean,
    organizationId: string | null,
    catalogPlanId?: string | null
) {
    if (organizationId && catalogPlanId && !ownerOrganizationId) return { organizationId }
    return ownerEnabled ? { organizationId: ownerOrganizationId } : null
}

export function membershipChanged() {
    return new ExceedingLimitException(
        translateMembershipError(
            'server-ai:Error.ConsumptionMembershipChanged',
            'The membership changed during execution.'
        )
    )
}

/** Lock in the same order as renewal. A late callback may only debit its original allowance. */
export async function settleConsumption(
    manager: EntityManager,
    records: MembershipRecordsService,
    input: RecordUsageInput,
    admission: ConsumptionEntitlement,
    settlement: number,
    tokenUsed: number
) {
    const { tenantId, userId, modelAccess } = input
    if (
        !modelAccess ||
        userId !== modelAccess.billableUserId ||
        (input.organizationId ?? null) !== admission.runtimeOrganizationId ||
        (admission.organizationId && admission.organizationId !== admission.runtimeOrganizationId) ||
        input.provider !== modelAccess.provider ||
        (modelAccess.modelType !== AiModelTypeEnum.LLM && input.model !== modelAccess.model) ||
        input.copilotId !== modelAccess.copilotId
    ) {
        throw new ExceedingLimitException(
            translateMembershipError('server-ai:Error.ConsumptionIdentityChanged', 'The billing identity changed.')
        )
    }
    if (
        modelAccess.planId !== admission.planId ||
        modelAccess.multiplier !== admission.multiplier ||
        (!admission.personalPointsOnly && (!admission.membershipPeriodId || !admission.membershipId)) ||
        !admission.planId ||
        !Number.isFinite(admission.cnyPerPoint) ||
        admission.cnyPerPoint <= 0 ||
        !Number.isFinite(admission.multiplier) ||
        admission.multiplier < 0
    )
        throw membershipChanged()
    const amount = applySettlementMultiplier(settlement, admission.multiplier)
    const points = calculatePointsFromCny(amount, admission.cnyPerPoint)

    const account = {
        organizationId: admission.organizationId,
        planId: admission.planId,
        cnyPerPoint: admission.cnyPerPoint,
        allowPersonalPoints: admission.allowPersonalPoints
    }
    if (admission.personalPointsOnly) {
        return postConsumption(manager, records, input, { ...account, membershipId: null }, points, 0, tokenUsed)
    }
    const identity = { tenantId, userId, organizationId: admission.organizationId ?? IsNull() }
    const members = manager.getRepository(UserMembership)
    const member = await members.findOne({
        where: { ...identity, id: admission.membershipId },
        lock: { mode: 'pessimistic_write' }
    })
    if (!member) throw membershipChanged()
    const periods = manager.getRepository(MembershipPeriod)
    const period = await periods.findOne({
        where: { ...identity, id: admission.membershipPeriodId, membershipId: member.id, planId: admission.planId },
        lock: { mode: 'pessimistic_write' }
    })
    if (!period || period.periodStart.toISOString() !== admission.periodStart) throw membershipChanged()
    const current = period.status === MembershipPeriodStatusEnum.Active
    if (
        current
            ? member.planId !== admission.planId || member.currentPeriodStart.toISOString() !== admission.periodStart
            : period.status !== MembershipPeriodStatusEnum.Completed
    )
        throw membershipChanged()
    const used = current ? member.pointsUsed : period.pointsUsed
    const allowance = current ? member.pointsGranted : period.pointsGranted
    const charged = allowance === null ? points : Math.min(points, Math.max(0, allowance - used))
    period.pointsUsed = used + charged
    if (current) member.pointsUsed = period.pointsUsed
    else member.pointsTotalUsed = (member.pointsTotalUsed ?? 0) + charged
    await members.save(member)
    await periods.save(period)
    return postConsumption(manager, records, input, { ...account, membershipId: member.id }, points, charged, tokenUsed)
}

// Both the synchronous API and receipt delivery post the same primary debit and optional wallet supplement.
export async function postConsumption(
    manager: EntityManager,
    records: MembershipRecordsService,
    input: RecordUsageInput,
    account: {
        organizationId: string | null
        planId: string
        membershipId: string | null
        cnyPerPoint: number
        allowPersonalPoints: boolean
    },
    points: number,
    charged: number,
    tokenUsed: number
) {
    const { tenantId, userId } = input
    const common = {
        tenantId,
        userId,
        actorId: input.actorId ?? userId,
        provider: input.provider,
        model: input.model,
        organizationId: account.organizationId,
        runtimeOrganizationId: input.organizationId,
        xpertId: input.xpertId,
        threadId: input.threadId,
        copilotId: input.copilotId,
        usageHour: input.usageHour ?? formatInUTC0(new Date(), USAGE_HOUR_FORMAT),
        accessSource: input.modelAccess?.accessSource ?? ModelAccessSourceEnum.Plan,
        modelGrantId: input.modelAccess?.grantId ?? null,
        recordedAt: input.recordedAt
    }
    let personal = 0
    if (points > charged && account.allowPersonalPoints) {
        await acquirePersonalPointsLock(manager, tenantId, userId)
        personal = Math.min(points - charged, await records.getPersonalPointsBalance(tenantId, userId, manager))
    }
    const walletOnly = account.membershipId === null
    const primaryPoints = walletOnly ? personal : charged
    const primary = await records.createLedger(manager, {
        ...common,
        ...billingLedgerFields(input, cnyFromPoints(primaryPoints, account.cnyPerPoint)),
        membershipId: account.membershipId,
        planId: account.planId,
        source: walletOnly ? MembershipLedgerSourceEnum.PersonalUsage : MembershipLedgerSourceEnum.Usage,
        tokenUsed,
        pointsDelta: -primaryPoints,
        sourceReference: input.sourceReference,
        chargedPoints: primaryPoints,
        excessPoints: Math.max(0, points - charged - personal)
    })
    if (!walletOnly && personal > 0) {
        await records.createLedger(manager, {
            ...common,
            membershipId: null,
            planId: null,
            source: MembershipLedgerSourceEnum.PersonalUsage,
            pointsDelta: -personal,
            tokenUsed: 0,
            sourceReference: input.sourceReference ? input.sourceReference + ':personal' : null,
            chargedPoints: personal,
            excessPoints: 0,
            settlementCurrency: input.settlementCurrency ?? 'CNY',
            settlementAmount: cnyFromPoints(personal, account.cnyPerPoint),
            exchangeRate: input.exchangeRate
        })
    }
    return primary
}
