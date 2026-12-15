import { MembershipPointLedger } from '../membership/membership-point-ledger.entity'
import { CopilotTokenUsageDeliveryService } from './copilot-token-usage-delivery.service'

describe('CopilotTokenUsageDeliveryService', () => {
    const billing = {
        tenantId: 'tenant',
        organizationId: 'org',
        copilotOrganizationId: null,
        userId: 'reader',
        copilotId: 'tenant-model',
        provider: 'vendor',
        providerScopeId: 'provider',
        threadId: 'thread',
        metricKeys: ['input', 'output']
    }
    function setup() {
        const manager = { connection: { options: { type: 'postgres' } }, query: jest.fn() }
        const user = { upsert: jest.fn().mockResolvedValue({ tokenLimit: 10, tokenUsed: 11 }) }
        const organization = { upsert: jest.fn().mockResolvedValue({ tokenLimit: 20, tokenUsed: 11 }) }
        const service = new CopilotTokenUsageDeliveryService(user as never, organization as never)
        const tokens = [5, 6].map((totalTokens) =>
            Object.assign(new MembershipPointLedger(), {
                unit: 'token',
                model: 'model',
                totalTokens,
                usageHour: '2026-01-01 05',
                priceAmount: 1,
                priceCurrency: 'CNY'
            })
        )
        return { manager, user, organization, service, tokens }
    }
    it('uses the receipt transaction, pinned hour and both provider and runtime scopes', async () => {
        const { manager, user, organization, service, tokens } = setup()
        expect(await service.deliver(manager as never, billing, tokens)).toEqual({
            userTokenLimitExceeded: true,
            organizationTokenLimitExceeded: false
        })
        expect(manager.query).toHaveBeenCalledTimes(1)
        expect(user.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'reader',
                orgId: null,
                organizationId: 'org',
                tokenUsed: 11,
                usageHour: '2026-01-01 05',
                currency: 'CNY',
                priceUsed: 2
            }),
            manager
        )
        expect(organization.upsert).toHaveBeenCalledWith(
            expect.objectContaining({ tokenUsed: 11, organizationId: 'org' }),
            manager
        )
    })
    it('does not mix currencies or manufacture an organization', async () => {
        const { manager, user, organization, service, tokens } = setup()
        tokens[1].priceCurrency = 'USD'
        await service.deliver(manager as never, { ...billing, organizationId: null }, tokens)
        expect(user.upsert).toHaveBeenCalledWith(
            expect.objectContaining({ priceUsed: undefined, currency: undefined, tokenUsed: 11 }),
            manager
        )
        expect(organization.upsert).not.toHaveBeenCalled()
    })
    it('does not count non-token metrics', async () => {
        const { manager, user, organization, service } = setup()
        await service.deliver(manager as never, billing, [
            Object.assign(new MembershipPointLedger(), { unit: 'generation', quantity: 1 })
        ])
        expect(user.upsert).not.toHaveBeenCalled()
        expect(organization.upsert).not.toHaveBeenCalled()
    })
})
