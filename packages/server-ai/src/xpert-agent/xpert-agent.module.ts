import { ExecutionTraceStore } from '../xpert-agent-execution/trace/trace.store'
import { WorkerAdmission } from './dynamic-subagents/worker-admission'
import { BackgroundWorkerStrategy } from './dynamic-subagents/background-strategy'
import { WorkerRunner } from './dynamic-subagents/worker-runner'
import { DynamicSubagentsMiddleware } from './dynamic-subagents/dynamic-subagents.middleware'
import { TemplateSubagentRuntimeService } from './template-subagents/template-subagent-runtime.service'
import { ActorTokenModule, RedisModule, TenantModule, TaskControlModule } from '@xpert-ai/server-core'
import { forwardRef, Module } from '@nestjs/common'
import { DiscoveryModule, RouterModule } from '@nestjs/core'
import { CqrsModule } from '@nestjs/cqrs'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AgentMiddlewareRegistry, WorkflowNodeRegistry, WorkflowTriggerRegistry } from '@xpert-ai/plugin-sdk'
import { ChatConversationModule } from '../chat-conversation/conversation.module'
import { CopilotCheckpointModule } from '../copilot-checkpoint'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { EnvironmentModule } from '../environment'
import { AgentMiddlewareRuntimeModule } from '../shared/agent/middleware-runtime/index'
import { ConversationTitleService } from '../shared/agent/conversation-title.service'
import { ExecutionControlModule } from '../execution-control/execution-control.module'
import { XpertAgentExecutionModule } from '../xpert-agent-execution'
import { XpertModule } from '../xpert/xpert.module'
import { CommandHandlers } from './commands/handlers'
import { QueryHandlers } from './queries/handlers'
import { XpertAgentNodeValidator } from './agent-validator'
import { XpertAgentGraphValidator } from './graph-validator'
import { XpertTitleMiddlewareService } from './title/xpert-title.middleware'
import { AgentInvocationGraphService } from '../agent-invocation/agent-invocation-graph.service'
import { Validators } from './workflow'
import { WorkflowCommandHandlers } from './workflow/handlers'
import { ConnectorMiddleware } from '../xpert-middleware/connector.middleware'
import { XpertAgentController } from './xpert-agent.controller'
import { XpertAgent } from './xpert-agent.entity'
import { XpertAgentService } from './xpert-agent.service'
import { Strategies, Validators as PluginValidators } from './plugins'
import { SkillPackageModule } from '../skill-package'
import { PromptWorkflowModule } from '../prompt-workflow'
import { AgentInvocationModule } from '../agent-invocation/agent-invocation.module'
import { NativeAgentCompiler } from '../agent-invocation/native-agent.compiler'
import { MiddlewareMcpAppsService } from '../mcp-app-runtime/middleware-mcp-apps.service'
import { McpAppBundleService } from '../mcp-publication/mcp-app-bundle.service'

@Module({
    imports: [
        RouterModule.register([{ path: '/xpert-agent', module: XpertAgentModule }]),
        TypeOrmModule.forFeature([XpertAgent, ChatMessage]),
        TenantModule,
        RedisModule,
        ActorTokenModule,
        CqrsModule,
        DiscoveryModule,
        AgentInvocationModule,

        CopilotCheckpointModule,
        forwardRef(() => ChatConversationModule),
        XpertAgentExecutionModule,
        AgentMiddlewareRuntimeModule,
        forwardRef(() => XpertModule),
        forwardRef(() => EnvironmentModule),
        ExecutionControlModule,
        TaskControlModule,
        SkillPackageModule,
        forwardRef(() => PromptWorkflowModule)
    ],
    controllers: [XpertAgentController],
    providers: [
        ExecutionTraceStore,
        WorkerAdmission,
        BackgroundWorkerStrategy,
        WorkerRunner,
        DynamicSubagentsMiddleware,
        TemplateSubagentRuntimeService,
        XpertAgentService,
        ConversationTitleService,
        XpertTitleMiddlewareService,
        AgentInvocationGraphService,
        NativeAgentCompiler,
        WorkflowTriggerRegistry,
        WorkflowNodeRegistry,
        AgentMiddlewareRegistry,
        MiddlewareMcpAppsService,
        McpAppBundleService,
        ConnectorMiddleware,
        XpertAgentNodeValidator,
        XpertAgentGraphValidator,
        ...CommandHandlers,
        ...WorkflowCommandHandlers,
        ...QueryHandlers,
        ...Validators,
        ...PluginValidators,
        ...Strategies
    ],
    exports: [XpertAgentService, AgentMiddlewareRegistry, MiddlewareMcpAppsService]
})
export class XpertAgentModule {}
