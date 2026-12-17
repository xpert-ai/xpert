import { RedisModule } from '@xpert-ai/server-core'
import { ExecutionTraceStore } from '../../xpert-agent-execution/trace/trace.store'
import { Module } from '@nestjs/common'
import { CqrsModule } from '@nestjs/cqrs'
import { ChatConversationModule } from '../conversation.module'
import { XpertModule } from '../../xpert/xpert.module'
import { XpertProjectAccessModule } from '../../xpert-project/project-access.module'
import { XpertProjectModule } from '../../xpert-project/project.module'
import { ConversationMapViewProvider } from './provider'
import { ConversationMapService } from './service'

@Module({
    imports: [
        RedisModule,
        CqrsModule,
        ChatConversationModule,
        XpertModule,
        XpertProjectModule,
        XpertProjectAccessModule
    ],
    providers: [ExecutionTraceStore, ConversationMapService, ConversationMapViewProvider]
})
export class ConversationMapModule {}
