import { IMembershipPlan, IModelAccessResolution, ModelGatewayUsageChannelEnum } from '@xpert-ai/contracts'
import { User } from '@xpert-ai/server-core'
import { MembershipPointLedger } from './membership-point-ledger.entity'
import { UserMembership } from './user-membership.entity'

export enum XpertBillingPayer {
    RuntimeUser = 'runtime_user',
    Creator = 'xpert_creator'
}

/** Pins the payer and multiplier at admission. No resource metadata is needed for settlement. */
export type ConsumptionEntitlement = Readonly<
    {
        organizationId: string | null
        planId: string
        multiplier: number
        runtimeOrganizationId: string | null
        cnyPerPoint: number
    } & (
        | {
              personalPointsOnly?: false
              membershipId: string
              membershipPeriodId: string
              periodStart: string
              allowPersonalPoints: boolean
          }
        | {
              personalPointsOnly: true
              allowPersonalPoints: true
              membershipId?: never
              membershipPeriodId?: never
              periodStart?: never
          }
    )
>

export type ModelDebitResult =
    | { status: 'charged' | 'already_charged'; ledger: MembershipPointLedger; exceeded: boolean }
    | { status: 'exempt'; reason: 'direct' }
    | { status: 'review'; reason: 'missing_entitlement' }

export type BilledModelAccess = IModelAccessResolution & { entitlement?: ConsumptionEntitlement }

export type RecordUsageInput = {
    tenantId: string
    organizationId?: string | null
    copilotOrganizationId?: string | null
    userId: string
    provider?: string
    model?: string
    tokenUsed?: number
    priceAmount?: number | null
    priceCurrency?: string | null
    settlementAmount?: number | null
    settlementCurrency?: string | null
    exchangeRate?: number | null
    sourceReference?: string | null
    usageHour?: string
    recordedAt?: Date
    actorId?: string
    xpertId?: string
    threadId?: string
    copilotId?: string
    modelAccess?: BilledModelAccess
}

export type RecordGatewayUsageInput = RecordUsageInput & {
    gatewayRequestId: string
    gatewayApiKeyId: string
    modelAccess: IModelAccessResolution
}

export type RecordGatewayUsageResult = {
    chargedPoints: number
    excessPoints: number
    ledger: MembershipPointLedger | null
}

export type BillableUserInput = Pick<RecordUsageInput, 'tenantId' | 'userId' | 'xpertId'> & {
    xpertBillingPayer?: XpertBillingPayer
}

export type MembershipWithPlan = UserMembership & { plan: IMembershipPlan }

export type MembershipAdminUserRow = User & { membership?: UserMembership | null }

export type MembershipScope = {
    tenantId: string
    organizationId: string | null
}

export interface MembershipPeriodSettlementResult {
    scanned: number
    settled: number
    skipped: number
    failed: number
}

export type ResolveScopeInput = {
    tenantId?: string | null
    organizationId?: string | null
}

export type EnsureScopeInitializedInput = ResolveScopeInput & {
    assignedById?: string | null
}

export type EnsureTenantDefaultMembershipInput = {
    tenantId: string
    userId: string
}

export type MembershipModelAccess = {
    tenantId: string
    organizationId: string | null
    membership: MembershipWithPlan
    persistedMembership?: MembershipWithPlan
    personalPointsOnly?: boolean
}

export type NumericRaw = Record<string, string | number | null | undefined>

export type MembershipUsageSummaryRaw = NumericRaw & {
    usageHour?: string | null
    usageChannel?: ModelGatewayUsageChannelEnum | null
    provider?: string | null
    model?: string | null
    organizationId?: string | null
    xpertId?: string | null
    threadId?: string | null
    copilotId?: string | null
    conversationTitle?: string | null
    xpertTitle?: string | null
    xpertName?: string | null
    firstUsedAt?: Date | string | null
    lastUsedAt?: Date | string | null
}
