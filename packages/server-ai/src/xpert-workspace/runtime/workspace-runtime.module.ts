import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { UserOrganization } from '@xpert-ai/server-core'
import { ApplicationWorkspacePolicyModule } from '../../plugin-resource/application/application-workspace-policy'
import { XpertWorkspace } from '../workspace.entity'
import { XpertWorkspaceAccessService } from '../workspace-access.service'
import { WorkspaceAccessRuntimeService } from './workspace-access-runtime.service'
import { WorkspaceRuntimeAccessService } from './workspace-runtime-access.service'

@Module({
    imports: [
        CqrsModule,
        TypeOrmModule.forFeature([XpertWorkspace, UserOrganization]),
        ApplicationWorkspacePolicyModule
    ],
    providers: [XpertWorkspaceAccessService, WorkspaceRuntimeAccessService, WorkspaceAccessRuntimeService],
    exports: [XpertWorkspaceAccessService, WorkspaceRuntimeAccessService]
})
export class WorkspaceRuntimeModule {}
