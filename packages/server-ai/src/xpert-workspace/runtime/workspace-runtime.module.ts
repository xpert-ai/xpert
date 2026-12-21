import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { UserOrganization } from '@xpert-ai/server-core'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { XpertWorkspace } from '../workspace.entity'
import { XpertWorkspaceAccessService } from '../workspace-access.service'
import { WorkspaceAccessRuntimeService } from './workspace-access-runtime.service'
import { WorkspaceRuntimeAccessService } from './workspace-runtime-access.service'

@Module({
    imports: [CqrsModule, TypeOrmModule.forFeature([XpertWorkspace, UserOrganization, PluginApplicationInstallation])],
    providers: [XpertWorkspaceAccessService, WorkspaceRuntimeAccessService, WorkspaceAccessRuntimeService],
    exports: [XpertWorkspaceAccessService, WorkspaceRuntimeAccessService]
})
export class WorkspaceRuntimeModule {}
