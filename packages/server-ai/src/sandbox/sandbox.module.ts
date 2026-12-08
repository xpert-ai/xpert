import { SandboxTerminalAuthGuard } from './sandbox-terminal-auth.guard'
import { FileActivityStorage } from './middlewares/file-activity-storage.service'
import { SandboxToolsCapabilityProvider } from '../xpert-template/capabilities/builtin-capabilities'
import { SandboxJobControlStore } from './sandbox-job/sandbox-job-control.store'
import { SandboxJobControlService } from './sandbox-job/sandbox-job-control.service'
import { TenantModule, TaskControlModule } from '@xpert-ai/server-core'
import { PluginInstance } from '@xpert-ai/server-core'
import { PluginSandboxOperationsService } from './plugin-operations/plugin-operations.service'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import {
    isDevelopmentSandboxRuntimeEnvironment,
    SandboxProviderRegistry,
    SandboxRuntimeProviderRegistry
} from '@xpert-ai/plugin-sdk'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CommandHandlers } from './commands/handlers'
import { SandboxConversationContextService } from './sandbox-conversation-context.service'
import { SandboxPreviewAuthGuard } from './sandbox-preview-auth.guard'
import { SandboxPreviewSessionService } from './sandbox-preview-session.service'
import { SandboxManagedServiceEntity } from './sandbox-managed-service.entity'
import { SandboxManagedServiceService } from './sandbox-managed-service.service'
import { SandboxService } from './sandbox.service'
import { SandboxController } from './sandbox.controller'
import { SandboxTerminalGateway } from './sandbox-terminal.gateway'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import { SandboxFileMiddleware, SandboxServiceMiddleware, SandboxShellMiddleware } from './middlewares'
import { SuperAdminOrganizationScopeModule } from '../shared/super-admin-organization-scope.module'
import {
    SandboxActionRegistry,
    SandboxJobEntity,
    SandboxJobRuntimeCapabilityService,
    SandboxRuntimeDefinitionRegistry
} from './sandbox-job'
import { SandboxRuntimeBindingSelector } from './sandbox-job/sandbox-runtime-binding-selector.service'
import { SandboxRuntimeHealthService } from './sandbox-job/sandbox-runtime-health.service'
import { SandboxJobCapacityService } from './sandbox-job/sandbox-job-capacity.service'
import { LocalBrowserRuntimeProvider } from './sandbox-job/local-browser-runtime.provider'
import { WorkspaceFilesRuntimeModule } from '../shared/runtime/workspace-files-runtime.module'
import { VolumeModule } from '../shared/volume'
import { NsjailSandboxProvider, NsjailWorkspacePathMapper } from './nsjail'
import { XpertProjectAccessModule } from '../xpert-project/project-access.module'
import { NsjailDocumentRuntimeProvider } from './nsjail/nsjail-document-runtime.provider'
import { NsjailComputeRuntimeProvider } from './nsjail/compute/nsjail-compute-runtime.provider'

// Local Browser Runtime is source-checkout tooling, never a production fallback.
const LOCAL_BROWSER_RUNTIME_PROVIDERS = isDevelopmentSandboxRuntimeEnvironment() ? [LocalBrowserRuntimeProvider] : []

@Module({
    imports: [
        RouterModule.register([{ path: '/sandbox', module: SandboxModule }]),
        TenantModule,
        TaskControlModule,
        CqrsModule,
        DiscoveryModule,
        TypeOrmModule.forFeature([
            PluginInstance,
            SandboxManagedServiceEntity,
            SandboxJobEntity,
            ChatConversation,
            ChatConversationThread
        ]),
        WorkspaceFilesRuntimeModule,
        VolumeModule,

        XpertProjectAccessModule,
        SuperAdminOrganizationScopeModule
    ],
    controllers: [SandboxController],
    providers: [
        PluginSandboxOperationsService,
        FileActivityStorage,
        SandboxService,
        SandboxToolsCapabilityProvider,
        SandboxManagedServiceService,
        SandboxPreviewSessionService,
        SandboxPreviewAuthGuard,
        SandboxProviderRegistry,
        SandboxRuntimeProviderRegistry,
        ...LOCAL_BROWSER_RUNTIME_PROVIDERS,
        NsjailComputeRuntimeProvider,
        NsjailDocumentRuntimeProvider,
        SandboxConversationContextService,
        SandboxTerminalGateway,
        SandboxTerminalAuthGuard,
        SandboxRuntimeDefinitionRegistry,
        SandboxRuntimeBindingSelector,
        SandboxRuntimeHealthService,
        SandboxActionRegistry,
        SandboxJobCapacityService,
        SandboxJobControlStore,
        SandboxJobControlService,
        SandboxJobRuntimeCapabilityService,
        NsjailSandboxProvider,
        NsjailWorkspacePathMapper,
        SandboxFileMiddleware,
        SandboxServiceMiddleware,
        SandboxShellMiddleware,
        ...CommandHandlers
    ],
    exports: [
        SandboxToolsCapabilityProvider,
        SandboxPreviewSessionService,
        SandboxService,
        SandboxManagedServiceService,
        SandboxProviderRegistry,
        SandboxRuntimeProviderRegistry,
        ...LOCAL_BROWSER_RUNTIME_PROVIDERS,
        NsjailComputeRuntimeProvider,
        NsjailDocumentRuntimeProvider,
        SandboxConversationContextService,
        SandboxJobRuntimeCapabilityService,
        SandboxRuntimeDefinitionRegistry,
        SandboxRuntimeBindingSelector,
        SandboxRuntimeHealthService,
        SandboxActionRegistry,
        NsjailSandboxProvider,
        NsjailWorkspacePathMapper,
        SandboxFileMiddleware,
        SandboxServiceMiddleware,
        SandboxShellMiddleware
    ]
})
export class SandboxModule {}
