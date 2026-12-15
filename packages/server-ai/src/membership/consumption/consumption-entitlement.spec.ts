import { MembershipPeriod } from '../membership-period.entity'
import { MembershipPeriodStatusEnum } from '@xpert-ai/contracts'
import {
    AiModelTypeEnum,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessSourceEnum
} from '@xpert-ai/contracts'
import { createMembership, createMembershipService } from '../testing/membership-service.test-fixture'
import { getMembershipFixture } from '../testing/membership.test-fixture'
import { MembershipPointLedger } from '../membership-point-ledger.entity'
import { UserMembership } from '../user-membership.entity'
import { RecordUsageInput } from '../membership.types'

jest.mock('../../xpert/xpert.entity', () => ({ Xpert: class Xpert {} }))

const input = {
    tenantId: 'tenant-1',
    userId: 'reader',
    organizationId: 'org',
    ownerOrganizationId: null,
    provider: 'p',
    model: 'embed'
}
function setup() {
    const ledger: MembershipPointLedger[] = []
    const manager = {
        connection: { options: { type: 'postgres' } },
        query: jest.fn(),
        getRepository: (entity: unknown) =>
            entity === UserMembership
                ? { findOne: async () => tenant, save: async (m: UserMembership) => m }
                : entity === MembershipPeriod
                  ? { findOne: async () => period, save: async (p: MembershipPeriod) => p }
                  : { findOne: async () => ledger[0] }
    }
    const service = createMembershipService(
        { transaction: jest.fn((callback) => callback(manager)) } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never
    )
    const { policy, lifecycle, records } = getMembershipFixture(service)
    const tenant = createMembership({ id: 'tenant-m', organizationId: null, userId: 'reader' })
    const org = createMembership({ id: 'org-m', organizationId: 'org', userId: 'reader' })
    const period = Object.assign(new MembershipPeriod(), {
        id: 'period-1',
        periodStart: tenant.currentPeriodStart,
        planId: tenant.planId,
        status: MembershipPeriodStatusEnum.Active,
        pointsUsed: 2,
        pointsGranted: 4
    })
    jest.spyOn(records, 'findActiveMembershipForUpdate').mockImplementation(async (_t, o) => (o ? org : tenant))
    jest.spyOn(lifecycle, 'ensureCurrentPeriodRecord').mockResolvedValue(period)
    const enabled = jest.spyOn(policy, 'isMembershipPlanEnabledForScope').mockResolvedValue(true)
    const permission = jest.spyOn(policy, 'hasMembershipUsePermission').mockResolvedValue(true)
    const find = jest.spyOn(lifecycle, 'findUsableMembership').mockImplementation(async (_t, o) => (o ? org : tenant))
    jest.spyOn(lifecycle, 'synchronizeCurrentPeriodProjection').mockResolvedValue(undefined)
    const wallet = jest.spyOn(records, 'getPersonalPointsBalance').mockResolvedValue(999)
    jest.spyOn(records, 'resolveTenantCnyPerPoint').mockResolvedValue(1)
    jest.spyOn(records, 'createLedger').mockImplementation(async (_m, l) => {
        const row = Object.assign(new MembershipPointLedger(), { id: 'ledger-' + ledger.length }, l)
        ledger.push(row)
        return row
    })
    return { service, tenant, org, find, enabled, wallet, ledger, permission, period }
}

describe('managed model consumption entitlement', () => {
    it.each([ModelAccessSourceEnum.Plan, ModelAccessSourceEnum.Grant])(
        'pins %s at admission even if the feature is later disabled',
        async (accessSource) => {
            const { service, tenant, enabled, ledger, period } = setup()
            const { access, records } = getMembershipFixture(service)
            const lookup = jest.spyOn(access, 'findModelAccessWithOrganizationSelfHeal').mockResolvedValue({
                tenantId: input.tenantId,
                organizationId: null,
                membership: tenant
            })
            const modelAccess = {
                allowed: true,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: input.userId,
                copilotId: 'conn',
                provider: 'p',
                copilotModelId: 'endpoint',
                model: 'endpoint',
                modelType: AiModelTypeEnum.LLM,
                scope: ModelAccessOwnershipScopeEnum.Tenant,
                planId: tenant.planId,
                accessSource,
                multiplier: 2
            }
            const admission = { ...input, copilotId: 'conn', model: 'endpoint' }
            const entitlement = await service.assertCanUse(admission, modelAccess)
            expect(entitlement).toMatchObject({
                membershipPeriodId: period.id,
                allowPersonalPoints: true,
                cnyPerPoint: 1,
                multiplier: 2
            })
            enabled.mockResolvedValue(false)
            jest.spyOn(records, 'resolveTenantCnyPerPoint').mockResolvedValue(8)
            const charge = {
                ...admission,
                model: 'alias',
                settlementAmount: 1,
                sourceReference: 'stable',
                modelAccess: { ...modelAccess, entitlement }
            }
            expect((await service.settleModelUsage(charge)).status).toBe('charged')
            expect((await service.settleModelUsage(charge)).status).toBe('already_charged')
            expect(lookup).toHaveBeenCalledTimes(1)
            expect(ledger).toHaveLength(1)
            expect(ledger[0]).toMatchObject({ pointsDelta: -2, accessSource })
        }
    )
    it('only exempts explicit direct access and holds a missing entitlement', async () => {
        const { service, ledger } = setup()
        const charge = { ...input, sourceReference: 'stable', settlementAmount: 1 }
        expect(await service.settleModelUsage(charge)).toMatchObject({ status: 'review' })
        expect(
            await service.settleModelUsage({
                ...charge,
                modelAccess: { accessSource: ModelAccessSourceEnum.Direct } as never
            })
        ).toMatchObject({ status: 'exempt' })
        expect(ledger).toHaveLength(0)
    })
    it('uses the same tenant membership across organizations and ignores direct model allowlists', async () => {
        const { service, tenant } = setup()
        tenant.plan.allowedModels = [{ provider: 'another', model: 'other' }]
        tenant.plan.modelMultipliers = [{ provider: 'p', model: 'embed', multiplier: 2 }]
        for (const organizationId of ['org', 'other']) {
            await expect(service.resolveConsumptionEntitlement({ ...input, organizationId })).resolves.toMatchObject({
                membershipId: 'tenant-m',
                organizationId: null,
                multiplier: 2
            })
        }
    })
    it('uses the organization for its own library and a purchased tenant catalog plan', async () => {
        const { service, org } = setup()
        await expect(
            service.resolveConsumptionEntitlement({ ...input, ownerOrganizationId: 'org' })
        ).resolves.toMatchObject({
            membershipId: 'org-m'
        })
        org.plan.catalogSourcePlanId = 'catalog'
        await expect(service.resolveConsumptionEntitlement(input)).resolves.toMatchObject({ membershipId: 'org-m' })
        org.pointsUsed = org.pointsGranted
        await expect(service.resolveConsumptionEntitlement(input)).rejects.toThrow()
    })
    it('rejects missing membership and exhaustion without borrowing wallet funds', async () => {
        const { service, tenant, wallet, find } = setup()
        tenant.pointsUsed = tenant.pointsGranted
        await expect(service.resolveConsumptionEntitlement(input)).rejects.toThrow()
        tenant.plan.modelMultipliers = [{ model: 'embed', multiplier: 0 }]
        await expect(service.resolveConsumptionEntitlement(input)).resolves.toMatchObject({ multiplier: 0 })
        find.mockResolvedValue(null)
        await expect(service.resolveConsumptionEntitlement(input)).rejects.toThrow()
        expect(wallet).not.toHaveBeenCalled()
    })
    it('keeps token-only accounting when memberships are disabled', async () => {
        const { service, enabled, find } = setup()
        enabled.mockResolvedValue(false)
        await expect(service.resolveConsumptionEntitlement(input)).resolves.toBeNull()
        expect(find).not.toHaveBeenCalled()
    })
    it('does not require a permission for an unrelated organization plan when tenant billing is disabled', async () => {
        const { service, enabled, permission, find, org } = setup()
        enabled.mockImplementation(async ({ organizationId }) => !!organizationId)
        permission.mockResolvedValue(false)
        find.mockResolvedValueOnce(null)
        await expect(service.resolveConsumptionEntitlement(input)).resolves.toBeNull()
        await expect(service.resolveConsumptionEntitlement(input)).resolves.toBeNull()
        expect(permission).not.toHaveBeenCalled()
        org.plan.catalogSourcePlanId = 'catalog'
        await expect(service.resolveConsumptionEntitlement(input)).rejects.toThrow()
        expect(permission).toHaveBeenCalledWith('tenant-1', 'reader')
    })
    it('rejects an organization resource from another runtime scope', async () => {
        const { service, find } = setup()
        await expect(
            service.resolveConsumptionEntitlement({ ...input, ownerOrganizationId: 'other' })
        ).rejects.toThrow()
        expect(find).not.toHaveBeenCalled()
    })
    it('settles a late report against the closed admission period after same-plan renewal', async () => {
        const { service, tenant, period, ledger } = setup()
        const entitlement = await service.resolveConsumptionEntitlement(input)
        period.status = MembershipPeriodStatusEnum.Completed
        tenant.currentPeriodStart = new Date('2026-08-01')
        tenant.pointsUsed = 0
        tenant.pointsTotalUsed = 2
        await service.recordUsage({
            ...input,
            copilotId: 'conn',
            settlementAmount: 1,
            sourceReference: 'late',
            modelAccess: {
                allowed: true,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: 'reader',
                copilotId: 'conn',
                copilotModelId: 'embed',
                provider: 'p',
                model: 'embed',
                modelType: AiModelTypeEnum.TEXT_EMBEDDING,
                accessSource: ModelAccessSourceEnum.Plan,
                planId: tenant.planId,
                scope: ModelAccessOwnershipScopeEnum.Tenant,
                multiplier: 1,
                entitlement
            }
        })
        expect(period.pointsUsed).toBe(3)
        expect(tenant.pointsUsed).toBe(0)
        expect(tenant.pointsTotalUsed).toBe(3)
        expect(ledger[0].chargedPoints).toBe(1)
    })
    it('pins the member, preserves runtime scope, and records overage once without wallet fallback', async () => {
        const { service, tenant, ledger, wallet, org } = setup()
        tenant.pointsGranted = 4
        const usage: RecordUsageInput = {
            ...input,
            copilotId: 'conn',
            copilotOrganizationId: null,
            sourceReference: 'provider:receipt',
            settlementAmount: 3,
            tokenUsed: 150,
            modelAccess: {
                allowed: true,
                channel: ModelAccessChannelEnum.Xpert,
                billableUserId: 'reader',
                provider: 'p',
                copilotId: 'conn',
                model: 'embed',
                copilotModelId: 'embed',
                modelType: AiModelTypeEnum.TEXT_EMBEDDING,
                accessSource: ModelAccessSourceEnum.Plan,
                planId: tenant.planId,
                scope: ModelAccessOwnershipScopeEnum.Tenant,
                multiplier: 2,
                entitlement: {
                    membershipId: 'tenant-m',
                    membershipPeriodId: 'period-1',
                    periodStart: tenant.currentPeriodStart.toISOString(),
                    runtimeOrganizationId: 'org',
                    cnyPerPoint: 1,
                    organizationId: null,
                    planId: tenant.planId,
                    multiplier: 2,
                    allowPersonalPoints: false
                }
            }
        }
        await expect(service.recordUsage({ ...usage, userId: 'someone-else' })).rejects.toThrow('identity changed')
        await expect(
            service.recordUsage({ ...usage, modelAccess: { ...usage.modelAccess, planId: 'reassigned' } })
        ).rejects.toThrow('membership changed')
        expect(ledger).toHaveLength(0)
        await service.recordUsage(usage)
        await service.recordUsage(usage)
        expect(ledger).toHaveLength(1)
        expect(ledger[0]).toMatchObject({
            membershipId: 'tenant-m',
            organizationId: null,
            runtimeOrganizationId: 'org',
            userId: 'reader',
            tokenUsed: 150,
            chargedPoints: 2,
            excessPoints: 4
        })
        expect(tenant.pointsUsed).toBe(4)
        expect(org.pointsUsed).toBe(2)
        expect(wallet).not.toHaveBeenCalled()
    })
})
