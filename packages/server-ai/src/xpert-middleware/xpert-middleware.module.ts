import { AIWidgetsModule } from '../ai/widgets/ai-widgets.module'
import { BlockingWidgetMiddleware } from './blocking-widget.middleware'
import { McpAccessWidgetModule } from '../mcp-consumer/discovery/access-widgets'
import { McpDiscoveryCapability } from '../mcp-consumer/discovery/discovery.capability'
import { McpDiscoveryMiddleware } from '../mcp-consumer/discovery/discovery.middleware'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { McpAppToolsMiddleware } from './mcp-app-tools.middleware'
import { ChatConversationModule } from '../chat-conversation'
import { BrowserAutomationMiddleware } from './browser-automation.middleware'
import { ClientEffectMiddleware } from './client-effect.middleware'
import { ClientToolMiddleware } from './client-tool.middleware'
import { ContextCompressionMiddleware } from './context-compression.middleware'
import { HumanInTheLoopMiddleware } from './human-in-the-loop.middleware'
import { LLMToolSelectorNameMiddleware } from './llm-tool-selector.middleware'
import { DesktopComputerMiddleware } from './desktop-computer.middleware'
import { OfficeAutomationMiddleware } from './office-automation.middleware'
import { RalphLoopMiddleware } from './ralph-loop.middleware'
import { StructuredOutputMiddleware } from './structured-output.middleware'
import { SummarizationMiddleware } from './summarization.middleware'
import { TodoListMiddleware } from './todo-list.middleware'
import { ThreadReferenceMiddleware } from './thread-reference.middleware'
import { PlanModeMiddleware } from './plan-mode/plan-mode.middleware'
import { PlanModeCapabilityProvider } from './plan-mode/plan-mode.capability'
import { RequestUserInputCapabilityProvider } from './request-user-input/request-user-input.capability'
import { RequestUserInputMiddleware } from './request-user-input/request-user-input.middleware'
import { WidgetsMiddleware } from './widgetsMiddleware'

@Module({
    imports: [CqrsModule, ChatConversationModule, McpAccessWidgetModule, AIWidgetsModule],
    providers: [
        McpDiscoveryMiddleware,
        McpDiscoveryCapability,
        WidgetsMiddleware,
        McpAppToolsMiddleware,
        ThreadReferenceMiddleware,
        BrowserAutomationMiddleware,
        ClientEffectMiddleware,
        ClientToolMiddleware,
        RequestUserInputMiddleware,
        PlanModeMiddleware,
        RequestUserInputCapabilityProvider,
        PlanModeCapabilityProvider,
        BlockingWidgetMiddleware,
        ContextCompressionMiddleware,
        HumanInTheLoopMiddleware,
        LLMToolSelectorNameMiddleware,
        DesktopComputerMiddleware,
        OfficeAutomationMiddleware,
        RalphLoopMiddleware,
        StructuredOutputMiddleware,
        SummarizationMiddleware,
        TodoListMiddleware
    ],
    exports: [
        McpDiscoveryMiddleware,
        WidgetsMiddleware,
        McpAppToolsMiddleware,
        ThreadReferenceMiddleware,
        BrowserAutomationMiddleware,
        ClientEffectMiddleware,
        ClientToolMiddleware,
        RequestUserInputMiddleware,
        PlanModeMiddleware,
        BlockingWidgetMiddleware,
        ContextCompressionMiddleware,
        HumanInTheLoopMiddleware,
        LLMToolSelectorNameMiddleware,
        DesktopComputerMiddleware,
        OfficeAutomationMiddleware,
        RalphLoopMiddleware,
        StructuredOutputMiddleware,
        SummarizationMiddleware,
        TodoListMiddleware
    ]
})
export class XpertMiddlewareModule {}
