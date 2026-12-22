import { isModelAllowed } from '../../membership/plans/membership-rules'
import { createFixture } from '../testing/model-access-service.test-fixture'

describe('plan coverage for model defaults', () => {
    afterEach(() => jest.restoreAllMocks())

    it('matches the tenant connection, provider, model and type under the current user membership', async () => {
        const { service, input, membershipService } = createFixture()
        const policy = service['policy']
        const rule = {
            provider: 'openai',
            model: input.copilotModelId,
            modelType: input.modelType,
            copilotId: input.copilotId
        }
        membershipService.isModelAllowed.mockImplementation(isModelAllowed)
        const plan = { allowedModels: [rule] }
        membershipService.findModelAccess.mockResolvedValue({ organizationId: null, membership: { plan } })
        expect(await policy.modelPlanCoverage(input)).toEqual({ hasMembership: true, included: true })
        expect(membershipService.findModelAccess).toHaveBeenCalledWith({
            tenantId: input.tenantId,
            organizationId: input.organizationId,
            userId: input.userId
        })
        plan.allowedModels = [{ ...rule, copilotId: 'another-connection' }]
        expect(await policy.modelPlanCoverage(input)).toEqual({ hasMembership: true, included: false })
    })

    it('separates a missing plan from an unrelated organization plan and supports inherited plan catalogs', async () => {
        const { service, input, membershipService } = createFixture()
        const policy = service['policy']
        membershipService.isModelAllowed.mockImplementation(isModelAllowed)
        membershipService.findModelAccess.mockResolvedValue(null)
        expect(await policy.modelPlanCoverage(input)).toEqual({ hasMembership: false, included: false })
        const plan = { allowedModels: [] }
        membershipService.findModelAccess.mockResolvedValue({
            organizationId: input.organizationId,
            membership: { plan }
        })
        expect(await policy.modelPlanCoverage(input)).toEqual({ hasMembership: true, included: false })
        membershipService.findModelAccess.mockResolvedValue({
            organizationId: input.organizationId,
            membership: { plan: { ...plan, catalogSourcePlanId: 'tenant-plan' } }
        })
        expect(await policy.modelPlanCoverage(input)).toEqual({ hasMembership: true, included: true })
    })

    it('does not use plan membership to restore a missing or disabled model', async () => {
        const { service, input, membershipService, copilotRepository } = createFixture()
        copilotRepository.findOne.mockResolvedValueOnce(null)
        expect(await service['policy'].modelPlanCoverage(input)).toBeNull()
        expect(membershipService.findModelAccess).not.toHaveBeenCalled()
    })
})
