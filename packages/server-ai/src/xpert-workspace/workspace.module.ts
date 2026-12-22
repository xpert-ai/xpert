import { AssistantSharingModule } from '../xpert/sharing/sharing.module'
import { ApiKeyModule } from '@xpert-ai/server-core'
import { WorkspaceApiKeyController } from './workspace-api-key.controller'
import { TenantModule, User, UserOrganization, UserOrganizationModule } from '@xpert-ai/server-core'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { RouterModule } from '@nestjs/core'
import { XpertWorkspaceController } from './workspace.controller'
import { XpertWorkspace } from './workspace.entity'
import { WorkspaceRuntimeModule } from './runtime/workspace-runtime.module'
import { XpertWorkspaceService } from './workspace.service'
import { QueryHandlers } from './queries/handlers'
import { CommandHandlers } from './commands/handlers'

@Module({
    imports: [
        ApiKeyModule,
        RouterModule.register([{ path: '/xpert-workspace', module: XpertWorkspaceModule }]),
        TypeOrmModule.forFeature([XpertWorkspace, User, UserOrganization]),
        WorkspaceRuntimeModule,
        AssistantSharingModule,
        TenantModule,
        UserOrganizationModule,
        CqrsModule
    ],
    controllers: [WorkspaceApiKeyController, XpertWorkspaceController],
    providers: [XpertWorkspaceService, ...QueryHandlers, ...CommandHandlers],
    exports: [XpertWorkspaceService, WorkspaceRuntimeModule]
})
export class XpertWorkspaceModule {}
