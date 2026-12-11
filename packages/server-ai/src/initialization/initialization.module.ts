import { OrganizationModule, UserModule, UserOrganizationModule } from '@xpert-ai/server-core'
import { BullModule } from '@nestjs/bull'
import { Module } from '@nestjs/common'
import { XpertModule } from '../xpert'
import { EnvironmentModule } from '../environment'
import { SkillPackageModule } from '../skill-package'
import { SkillRepositoryIndexModule, SkillRepositoryModule } from '../skill-repository'
import { XpertTemplateModule } from '../xpert-template/xpert-template.module'
import { XpertWorkspaceModule } from '../xpert-workspace/workspace.module'
import { MembershipModule } from '../membership'
import { ModelAccessModule } from '../model-access'
import { ModelGatewayModule } from '../model-gateway'
import { AssistantBindingModule } from '../assistant-binding'
import { AI_BOOTSTRAP_QUEUE } from './constants'
import { ServerAIBootstrapProcessor } from './bootstrap.processor'
import { ServerAIBootstrapService } from './bootstrap.service'
import { BosiRecoveryController } from './bosi-recovery.controller'
import { BosiRecoveryService } from './bosi-recovery.service'

@Module({
    imports: [
        BullModule.registerQueue({
            name: AI_BOOTSTRAP_QUEUE
        }),
        OrganizationModule,
        UserModule,
        UserOrganizationModule,
        XpertWorkspaceModule,
        EnvironmentModule,
        SkillPackageModule,
        SkillRepositoryModule,
        SkillRepositoryIndexModule,
        XpertModule,
        XpertTemplateModule,
        MembershipModule,
        ModelAccessModule,
        ModelGatewayModule,
        AssistantBindingModule
    ],
    controllers: [BosiRecoveryController],
    providers: [ServerAIBootstrapProcessor, ServerAIBootstrapService, BosiRecoveryService]
})
export class InitializationModule {}
