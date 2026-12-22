import { ConnectionReferencesService } from './connection-references.service'
import { ConnectionDeletionModule } from './connection-deletion/connection-deletion.module'
import { CopilotModel } from '../copilot-model/copilot-model.entity'
import { Xpert } from '../xpert/xpert.entity'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { RouterModule } from '@nestjs/core'
import { TenantModule } from '@xpert-ai/server-core'
import { UserModule } from '@xpert-ai/server-core'
import { CopilotController } from './copilot.controller'
import { CopilotModelCatalogController } from './model-catalog/model-catalog.controller'
import { CopilotModelCatalogService } from './model-catalog/model-catalog.service'
import { Copilot } from './copilot.entity'
import { QueryHandlers } from './queries/handlers/index'
import { CopilotService } from './copilot.service'
import { AIModelModule } from '../ai-model'
import { CommandHandlers } from './commands/handlers'
import { CopilotProviderModule } from '../copilot-provider'
import { MembershipModule } from '../membership'
import { ModelAccessModule } from '../model-access'
import { PrimaryModelSmokeService } from './primary-model-smoke.service'
import { CopilotRoleDefault } from './role-defaults/role-default.entity'
import { CopilotRoleDefaultService } from './role-defaults/role-default.service'
import { CopilotRoleDefaultController } from './role-defaults/role-default.controller'

@Module({
    imports: [
        ConnectionDeletionModule,
        RouterModule.register([{ path: '/copilot', module: CopilotModule }]),
        TypeOrmModule.forFeature([Copilot, CopilotRoleDefault, CopilotModel, Xpert]),
        TenantModule,
        CqrsModule,
        UserModule,
        AIModelModule,
        CopilotProviderModule,
        MembershipModule,
        ModelAccessModule
    ],
    controllers: [CopilotRoleDefaultController, CopilotModelCatalogController, CopilotController],
    providers: [
        ConnectionReferencesService,
        CopilotService,
        CopilotModelCatalogService,
        CopilotRoleDefaultService,
        PrimaryModelSmokeService,
        ...QueryHandlers,
        ...CommandHandlers
    ],
    exports: [CopilotService, CopilotRoleDefaultService]
})
export class CopilotModule {}
