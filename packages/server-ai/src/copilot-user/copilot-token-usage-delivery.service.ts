import { Injectable } from '@nestjs/common'
import { EntityManager } from 'typeorm'
import { CopilotOrganizationService } from '../copilot-organization/copilot-organization.service'
import type { ModelUsageBillingSnapshot } from '../copilot-usage/model-usage/model-usage-delivery-receipt.entity'
import { acquireUsageSourceLock } from '../membership/membership-locks'
import type { MembershipPointLedger } from '../membership/membership-point-ledger.entity'
import { CopilotUserService } from './copilot-user.service'

export type CopilotTokenUsageDeliveryResult = {
    userTokenLimitExceeded: boolean
    organizationTokenLimitExceeded: boolean
}

@Injectable()
export class CopilotTokenUsageDeliveryService {
    constructor(
        private readonly copilotUserService: CopilotUserService,
        private readonly copilotOrganizationService: CopilotOrganizationService
    ) {}

    /** The settlement owner locks the receipt and commits these rollups with their timestamps. */
    async deliver(
        manager: EntityManager,
        scope: ModelUsageBillingSnapshot,
        entries: MembershipPointLedger[]
    ): Promise<CopilotTokenUsageDeliveryResult> {
        const tokens = entries.filter((e) => e.unit === 'token')
        const tokenUsed = tokens.reduce((sum, e) => sum + Number(e.totalTokens ?? 0), 0)
        const { tenantId, organizationId, userId, copilotId, provider, tokenLimit, xpertId, threadId } = scope
        if (!userId || !tokenUsed) return { userTokenLimitExceeded: false, organizationTokenLimitExceeded: false }

        const { model, usageHour, priceCurrency } = tokens[0]
        const priced = tokens.every((e) => e.priceAmount != null && e.priceCurrency === priceCurrency)
        const usage = {
            tenantId,
            organizationId,
            copilotId,
            provider,
            model,
            tokenLimit,
            tokenUsed,
            priceUsed: priced ? tokens.reduce((sum, e) => sum + Number(e.priceAmount), 0) : undefined,
            currency: priced ? priceCurrency : undefined
        }
        // Distinct requests may update the same organization row simultaneously.
        await acquireUsageSourceLock(
            manager,
            tenantId,
            JSON.stringify(['model-rollup', organizationId, provider, model])
        )
        const user = await this.copilotUserService.upsert(
            { ...usage, userId, xpertId, threadId, orgId: scope.copilotOrganizationId, usageHour },
            manager
        )
        const organization = organizationId ? await this.copilotOrganizationService.upsert(usage, manager) : null
        return {
            userTokenLimitExceeded: Boolean(user.tokenLimit && user.tokenUsed >= user.tokenLimit),
            organizationTokenLimitExceeded: Boolean(
                organization?.tokenLimit && organization.tokenUsed >= organization.tokenLimit
            )
        }
    }
}
