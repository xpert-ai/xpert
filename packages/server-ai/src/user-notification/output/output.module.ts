import { OutboxManagement } from '../agent-outbox/outbox-management'
import { OutboxHistory } from '../agent-outbox/outbox-history'
import { AgentOutboxViewProvider } from '../views/agent-outbox.provider'
import { RoutedOutbox } from '../agent-outbox/routed-outbox'
import { Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { CqrsModule } from '@nestjs/cqrs'
import { IntegrationModule } from '@xpert-ai/server-core'
import { AgentEventModule } from '../../agent-event/agent-event.module'
import { AgentInvocationModule } from '../../agent-invocation/agent-invocation.module'
import { AssistantSharingModule } from '../../xpert/sharing/sharing.module'
import { AgentOutboxCapability } from '../agent-outbox/agent-outbox.capability'
import { AgentOutboxMiddleware } from '../agent-outbox/agent-outbox.middleware'
import { AgentOutboxService } from '../agent-outbox/agent-outbox.service'
import { OutputDispatch } from './output-dispatch'

@Module({
    imports: [
        DiscoveryModule,
        IntegrationModule,
        AgentEventModule,
        AgentInvocationModule,
        CqrsModule,
        AssistantSharingModule
    ],
    providers: [
        OutboxManagement,
        OutboxHistory,
        AgentOutboxViewProvider,
        RoutedOutbox,
        OutputDispatch,
        AgentOutboxService,
        AgentOutboxMiddleware,
        AgentOutboxCapability
    ],
    exports: [AgentEventModule, OutputDispatch, AgentOutboxService]
})
export class AgentOutputModule {}
