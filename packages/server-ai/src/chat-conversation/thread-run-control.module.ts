import { RedisModule } from '@xpert-ai/server-core'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ExecutionControlModule } from '../execution-control/execution-control.module'
import { ChatConversationThread } from './conversation-thread.entity'
import { ThreadRunControlService } from './thread-run-control.service'

/** Interactive and background callers must share the same process-local writer registry
 * and reconciliation timer. Import this module instead of providing the service again. */
@Module({
    imports: [RedisModule, ExecutionControlModule, TypeOrmModule.forFeature([ChatConversationThread])],
    providers: [ThreadRunControlService],
    exports: [ThreadRunControlService]
})
export class ThreadRunControlModule {}
