import { BackgroundTaskService } from './background-task.service'
import { AssistantOperations } from '../../authorization/assistant-operations'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import {
    AllowClientSecretBindings,
    ApiKeyOrClientSecretAuthGuard,
    Permissions,
    Public,
    ResourceAction,
    TransformInterceptor,
    ZodValidationPipe
} from '@xpert-ai/server-core'
import { BadRequestException, Controller, Get, Param, Query, UseGuards, UseInterceptors } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { AssertChatConversationAccessQuery } from '../../chat-conversation/queries/conversation-assert-access.query'
import { assertPublicXpertSessionConversationAccess } from '../../authorization/assistant-conversation-access'
import { AgentTranscriptService } from './agent-transcript.service'
import { listQuery, ListQuery, readQuery, TranscriptQuery, BackgroundQuery } from './agent-transcript'
import { AssistantThreadScopeGuard } from '../assistant-thread-scope.guard'

@Public()
@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT)
@UseGuards(ApiKeyOrClientSecretAuthGuard, AssistantThreadScopeGuard)
@UseInterceptors(TransformInterceptor)
@Controller('threads')
@Permissions(AIPermissionsEnum.CHAT_VIEW)
export class AgentTranscriptController {
    constructor(
        private readonly transcripts: AgentTranscriptService,
        private readonly queryBus: QueryBus,
        private readonly tasks: BackgroundTaskService
    ) {}

    private async ensureThreadAccess(threadId: string) {
        const conversation = await this.queryBus.execute(new AssertChatConversationAccessQuery({ threadId }, 'read'))
        await assertPublicXpertSessionConversationAccess(conversation, this.queryBus)
        return { conversation }
    }

    @Get(':thread_id/agent-runs')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async listAgentRuns(
        @Param('thread_id') threadId: string,
        @Query(new ZodValidationPipe(listQuery, () => new BadRequestException())) query: ListQuery
    ) {
        const { conversation } = await this.ensureThreadAccess(threadId)
        return this.transcripts.list({ conversation, threadId }, query)
    }

    @Get(':thread_id/runs/:run_id/transcript')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async readAgentTranscript(
        @Param('thread_id') threadId: string,
        @Param('run_id') runId: string,
        @Query(new ZodValidationPipe(readQuery, () => new BadRequestException()))
        query: TranscriptQuery | BackgroundQuery
    ) {
        const { conversation } = await this.ensureThreadAccess(threadId)
        if ('background' in query) return this.tasks.read({ conversation, threadId }, runId, query)
        return this.transcripts.read({ conversation, threadId }, runId, query)
    }
}
