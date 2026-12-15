import { BullModule } from '@nestjs/bull'
import { ModelUsageSettlementService, USAGE_INGRESS_QUEUE } from './model-usage/model-usage-settlement.service'
import { CopilotOrganizationModule } from '../copilot-organization/copilot-organization.module'
import { CopilotUserService } from '../copilot-user/copilot-user.service'
import { CopilotTokenUsageDeliveryService } from '../copilot-user/copilot-token-usage-delivery.service'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { RouterModule } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { TenantModule, User } from '@xpert-ai/server-core'
import { CopilotOrganization } from '../copilot-organization/copilot-organization.entity'
import { CopilotUser } from '../copilot-user/copilot-user.entity'
import { MembershipModule } from '../membership/membership.module'
import { MembershipPointLedger } from '../membership/membership-point-ledger.entity'
import { CopilotUsageController } from './copilot-usage.controller'
import { CopilotUsageService } from './copilot-usage.service'
import { ModelUsageLedgerService } from './model-usage/model-usage-ledger.service'
import { ModelUsageDeliveryReceipt } from './model-usage/model-usage-delivery-receipt.entity'

@Module({
    imports: [
        RouterModule.register([{ path: '/copilot-usage', module: CopilotUsageModule }]),
        CqrsModule,
        BullModule.registerQueue({ name: USAGE_INGRESS_QUEUE }),
        TypeOrmModule.forFeature([
            CopilotUser,
            CopilotOrganization,
            MembershipPointLedger,
            ModelUsageDeliveryReceipt,
            User
        ]),
        CopilotOrganizationModule,
        MembershipModule,
        TenantModule
    ],
    controllers: [CopilotUsageController],
    providers: [
        CopilotUsageService,
        ModelUsageLedgerService,
        CopilotUserService,
        CopilotTokenUsageDeliveryService,
        ModelUsageSettlementService
    ],
    exports: [CopilotUsageService, CopilotUserService]
})
export class CopilotUsageModule {}
