import { forwardRef, Global, Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN, type AgentMiddlewareRuntimeServiceApi } from '@xpert-ai/plugin-sdk'
import { ActorTokenRuntimeModule } from '@xpert-ai/server-core'
import { AgentInvocationModule } from '../../agent-invocation/agent-invocation.module'
import { KnowledgeDocumentModule } from '../../knowledge-document/document.module'
import { ModelRuntimeModule } from './model-runtime.module'
import { RuntimeService } from './runtime.service'
import { FileRuntimeModule } from '../../file-understanding/runtime/file-runtime.module'
import { WorkspaceFilesRuntimeModule } from './workspace-files-runtime.module'
import { ConnectorModule } from '../../connector/connector.module'
import { ArtifactsModule } from '../../artifacts/artifacts.module'
import { CollaborationModule } from '../../collaboration/collaboration.module'
import { RuntimeCapabilityModule } from './runtime-capability.module'
import { AgentEvolutionModule } from '../../agent-evolution/agent-evolution.module'
import { ExecutionObservationModule } from '../../xpert-agent-execution/observability/observation.module'
import { ConversationRuntimeModule } from '../../chat-conversation/conversation-runtime.module'

@Module({
    imports: [
        CqrsModule,
        ConversationRuntimeModule,
        RuntimeCapabilityModule,
        ModelRuntimeModule,
        ExecutionObservationModule,
        AgentEvolutionModule,
        WorkspaceFilesRuntimeModule,
        FileRuntimeModule,
        ConnectorModule,
        ArtifactsModule,
        CollaborationModule,
        ActorTokenRuntimeModule,
        forwardRef(() => AgentInvocationModule),
        forwardRef(() => KnowledgeDocumentModule)
    ],
    providers: [RuntimeService],
    exports: [RuntimeService]
})
export class RuntimeModule {}

// Keep the SDK entry point global without exporting the trusted assembler to plugin modules.
@Global()
@Module({
    imports: [RuntimeModule],
    providers: [
        {
            provide: XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN,
            inject: [RuntimeService],
            useFactory: (runtime: RuntimeService): AgentMiddlewareRuntimeServiceApi => ({
                createScopedApi: (scope) => runtime.createScopedApi(scope, undefined, undefined, 'plugin')
            })
        }
    ],
    exports: [XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN]
})
export class PluginRuntimeModule {}
