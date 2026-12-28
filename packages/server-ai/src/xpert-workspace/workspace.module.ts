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
import { XpertProject } from '../xpert-project/entities/project.entity'
import { WorkspaceManagementTargetResolver } from './workspace-management-target-resolver.service'
import { XpertProjectAccessModule } from '../xpert-project/project-access.module'

@Module({
    imports: [
        ApiKeyModule,
        RouterModule.register([{ path: '/xpert-workspace', module: XpertWorkspaceModule }]),
        TypeOrmModule.forFeature([XpertWorkspace, User, UserOrganization]),
        TypeOrmModule.forFeature([XpertProject]),
        WorkspaceRuntimeModule,
        AssistantSharingModule,
        XpertProjectAccessModule,
        TenantModule,
        UserOrganizationModule,
        CqrsModule
    ],
    controllers: [WorkspaceApiKeyController, XpertWorkspaceController],
    providers: [XpertWorkspaceService, WorkspaceManagementTargetResolver, ...QueryHandlers, ...CommandHandlers],
    exports: [XpertWorkspaceService, WorkspaceRuntimeModule, WorkspaceManagementTargetResolver]
})
export class XpertWorkspaceModule {}
