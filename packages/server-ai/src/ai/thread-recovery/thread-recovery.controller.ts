import { AssistantOperations } from '../../authorization/assistant-operations'
import { Permissions } from '@xpert-ai/server-core'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { ReadThreadControlViewQuery } from '../../chat-conversation/control-view/read-thread-control-view.query'
import { Controller, Get, Param, Post, UseGuards, UseInterceptors } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { SecretTokenBindingType, TChatThreadCapabilities } from '@xpert-ai/contracts'
import {
    AllowClientSecretBindings,
    ResourceAction,
    ApiKeyOrClientSecretAuthGuard,
    Public,
    TransformInterceptor
} from '@xpert-ai/server-core'
import { AssertChatConversationAccessQuery } from '../../chat-conversation/queries/conversation-assert-access.query'
import { ThreadRecoveryService } from '../../chat-conversation/recovery/thread-recovery.service'
import { assertPublicXpertSessionConversationAccess } from '../../authorization/assistant-conversation-access'
import { ThreadDTO } from '../dto/thread.dto'

@Public()
@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT)
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@UseInterceptors(TransformInterceptor)
@Controller('threads')
@Permissions(AIPermissionsEnum.CHAT_VIEW)
export class ThreadRecoveryController {
    constructor(
        private readonly recovery: ThreadRecoveryService,
        private readonly queryBus: QueryBus
    ) {}

    @Get(':thread_id/capabilities')
    async capabilities(@Param('thread_id') threadId: string): Promise<TChatThreadCapabilities> {
        await this.access(threadId, 'read')
        const { controlView } = await this.queryBus.execute(new ReadThreadControlViewQuery(threadId))
        return { ...controlView.actions, controlView }
    }

    @Get(':thread_id/control-view')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    async controlView(@Param('thread_id') threadId: string) {
        await this.access(threadId, 'read')
        return (await this.queryBus.execute(new ReadThreadControlViewQuery(threadId))).controlView
    }

    @Post(':thread_id/recovery/source')
    async returnToSource(@Param('thread_id') threadId: string) {
        await this.access(threadId, 'contribute')
        const sourceThreadId = await this.recovery.getSourceThreadId(threadId)
        await this.access(sourceThreadId, 'contribute')
        const thread = await this.recovery.returnToSource(threadId)
        return new ThreadDTO(thread.conversation, {}, thread)
    }

    private async access(threadId: string, operation: 'read' | 'contribute') {
        const conversation = await this.queryBus.execute(new AssertChatConversationAccessQuery({ threadId }, operation))
        await assertPublicXpertSessionConversationAccess(conversation, this.queryBus)
    }
}
