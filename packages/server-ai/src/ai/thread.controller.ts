import { AssistantOperations } from '../authorization/assistant-operations'
import { WorkerProgressQuery } from '../xpert-agent/dynamic-subagents/queries/index'
import { runtimeSubAgentIdentity } from '../shared/stream/agent-run-identity'
import { threadMetadataPatchSchema, ThreadMetadataPatch } from '../chat-conversation/thread-title.schema'
import { MessageWidgets } from '../chat-message/widgets/message-widgets'
import { Permissions } from '@xpert-ai/server-core'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { runtimePresentationError, runtimeStream, usesRuntimePresentation } from './runtime-presentation'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ReadThreadControlViewQuery } from '../chat-conversation/control-view/read-thread-control-view.query'
import { publicRunControl } from '../chat-conversation/control-view/public-run-control'
import { ThreadReadDiagnosticsInterceptor } from './thread-activity/thread-read-diagnostics.interceptor'
import type { AgentDiscoveryCache } from './agent-transcript/agent-transcript.service'
import { ThreadActivityService } from './thread-activity/thread-activity.service'
import { threadActivityStream } from './thread-activity/thread-activity-stream'
import { threadActivityErrors } from './thread-activity/thread-activity-errors'
import { t } from 'i18next'
import { CheckpointTuple } from '@langchain/langgraph'
import { Metadata, Run, ThreadState } from '@langchain/langgraph-sdk'
import {
    appendMessagePlainText,
    ChatMessageTypeEnum,
    createMessageAppendContextTracker,
    IUser,
    IXpertAgentExecution,
    SecretTokenBindingType,
    USAGE_HOUR_FORMAT
} from '@xpert-ai/contracts'
import {
    AllowClientSecretBindings,
    ResourceAction,
    AuthorizationService,
    ApiKeyOrClientSecretAuthGuard,
    CurrentUser,
    Public,
    TransformInterceptor,
    ZodValidationPipe
} from '@xpert-ai/server-core'
import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    ForbiddenException,
    Get,
    Header,
    Headers,
    HttpCode,
    HttpStatus,
    Logger,
    NotFoundException,
    Optional,
    Param,
    Patch,
    Post,
    Query,
    Req,
    Res,
    Sse,
    UseGuards,
    UseInterceptors
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { Request, Response } from 'express'
import { filter, lastValueFrom, map, Observable, reduce } from 'rxjs'
import { IsNull } from 'typeorm'
import { CopilotCheckpointGetTupleQuery } from '../copilot-checkpoint'
import { UnimplementedException } from '../core'
import { threadCopySchema, CopyConversationThreadInput } from '../chat-conversation/thread-copy.schema'
import {
    FindAgentExecutionsQuery,
    GetAgentExecutionRunSummaryQuery,
    GetAgentExecutionRunStatusQuery,
    GetThreadContextUsageQuery,
    TAgentExecutionRunSummary,
    XpertAgentExecutionOneQuery
} from '../xpert-agent-execution'
import { AiService } from './ai.service'
import { RunCreateStreamCommand, ThreadCreateCommand, ThreadDeleteCommand } from './commands'
import { FindThreadQuery, SearchThreadsQuery } from './queries'
import type { components } from './schemas/agent-protocol-schema'
import { RedisSseStreamService, SseConnectionOwnerCandidate } from '../shared/stream'
import { writeSseResponse } from '../shared/stream/write-sse-response'
import {
    AssertChatConversationAccessQuery,
    CancelConversationCommand,
    type ChatConversationAccessOperation
} from '../chat-conversation'
import { CopilotUserUsageQuery } from '../copilot-user/queries'
import { formatInUTC0 } from '../shared/utils'
import { ChatConversationThreadService } from '../chat-conversation'
import { assertPublicXpertSessionConversationAccess } from '../authorization/assistant-conversation-access'
import { assertSideChatCopy, assertSideChatMutation } from './side-chat-access'
import { ThreadRunControlService } from '../chat-conversation/thread-run-control.service'
import { CancelExternalAssistantCommand } from '../chat-conversation/commands/cancel-external-assistant.command'
import { toAgentRunSummary } from './agent-run-summary'

const SSE_HEARTBEAT_INTERVAL_MS = 30000
const SSE_HEARTBEAT_COMMENT = ': keep-alive\n\n'

function startSseHeartbeat(res: Response) {
    if (res.destroyed || res.writableEnded) {
        return
    }

    const heartbeatInterval = setInterval(() => {
        if (res.destroyed || res.writableEnded) {
            clearInterval(heartbeatInterval)
            return
        }
        res.write(SSE_HEARTBEAT_COMMENT)
    }, SSE_HEARTBEAT_INTERVAL_MS)

    res.once('close', () => clearInterval(heartbeatInterval))
    res.once('finish', () => clearInterval(heartbeatInterval))
}

@ApiTags('AI/Threads')
@ApiBearerAuth()
@Public()
@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT)
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@UseInterceptors(TransformInterceptor)
@Controller('threads')
@Permissions(AIPermissionsEnum.XPERT_VIEW)
export class ThreadsController {
    readonly #logger = new Logger(ThreadsController.name)

    constructor(
        private readonly aiService: AiService,
        private readonly queryBus: QueryBus,
        private readonly commandBus: CommandBus,
        private readonly redisSseStreamService: RedisSseStreamService,
        @Optional() private readonly conversationThreadService?: ChatConversationThreadService,
        @Optional() private readonly threadRunControl?: ThreadRunControlService,
        @Optional() private readonly activity?: ThreadActivityService,
        @Optional() private readonly widgets?: MessageWidgets,
        @Optional() private readonly authorization?: AuthorizationService
    ) {}

    private presentRunStream(stream: Parameters<typeof runtimeStream>[0], threadId: string, req: Request) {
        const restricted = usesRuntimePresentation()
        return runtimeStream(
            stream,
            restricted,
            this.widgets && ((ids) => this.widgets.resolve(threadId, ids, restricted)),
            req.headers?.['x-xpert-agent-transcript'] === '1'
        )
    }

    // Threads: A thread contains the accumulated outputs of a group of runs.

    @Post()
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.CreateConversation)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async createThread(@Body() body: components['schemas']['ThreadCreate'], @CurrentUser() user: IUser) {
        return await this.commandBus.execute(new ThreadCreateCommand(body))
    }

    @HttpCode(HttpStatus.OK)
    @Post('search')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async searchThreads(@Body() req: components['schemas']['ThreadSearchRequest']) {
        return this.queryBus.execute(new SearchThreadsQuery(req))
    }

    @UseInterceptors(ThreadReadDiagnosticsInterceptor)
    @Get(':thread_id')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async getThread(@Param('thread_id') thread_id: string) {
        return await this.queryBus.execute(new FindThreadQuery(thread_id))
    }

    @Header('content-type', 'text/event-stream')
    @Header('Connection', 'keep-alive')
    @UseInterceptors(ThreadReadDiagnosticsInterceptor)
    @Get(':thread_id/stream')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async streamThreadActivity(@Req() req: Request, @Res() res: Response, @Param('thread_id') threadId: string) {
        await this.ensureThreadAccess(threadId)
        if (!this.activity) throw new UnimplementedException()
        startSseHeartbeat(res)
        const agentCache: AgentDiscoveryCache | undefined =
            req.headers?.['x-xpert-agent-transcript'] === '1' ? new Map() : undefined
        const events = threadActivityStream(
            async () => {
                const { conversation } = await this.ensureThreadAccess(threadId)
                const activity = await this.activity.snapshot(conversation, threadId, agentCache)
                const { controlView } = await this.queryBus.execute(new ReadThreadControlViewQuery(threadId))
                return { ...activity, controlView }
            },
            undefined,
            req.query?.activity_index === '1'
        ).pipe(threadActivityErrors())
        writeSseResponse(req, res, events)
    }

    @Patch(':thread_id')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.ManageOwnConversation)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async patchThread(
        @Param('thread_id') threadId: string,
        @Body(
            new ZodValidationPipe(
                threadMetadataPatchSchema,
                () =>
                    new BadRequestException(
                        t('server-ai:Error.ThreadMetadataPatchInvalid', {
                            defaultValue:
                                'Provide a title of 1–200 characters or a boolean archived flag; other metadata cannot be patched.'
                        })
                    )
            )
        )
        body: ThreadMetadataPatch
    ) {
        const access = await this.ensureThreadAccess(threadId, 'manage')
        if (!this.conversationThreadService) throw new UnimplementedException()
        await assertSideChatMutation(this.authorization, access, threadId, this.conversationThreadService)
        const thread =
            'archived' in body.metadata
                ? await this.conversationThreadService.archiveSideChat(threadId, body.metadata.archived)
                : await this.conversationThreadService.renameThread(threadId, body.metadata.title)
        const { ThreadDTO } = await import('./dto/thread.dto')
        return new ThreadDTO(thread.conversation, {}, thread)
    }

    @HttpCode(HttpStatus.ACCEPTED)
    @Delete(':thread_id')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.ManageOwnConversation)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async deleteThread(@Param('thread_id') thread_id: string) {
        const access = await this.ensureThreadAccess(thread_id, 'manage')
        await assertSideChatMutation(this.authorization, access, thread_id, this.conversationThreadService)
        return await this.commandBus.execute(new ThreadDeleteCommand(thread_id))
    }

    @Get(':thread_id/state')
    async getThreadState(@Param('thread_id') thread_id: string, @Query() query: any) {
        await this.ensureThreadAccess(thread_id)
        console.log(query)
        const tuple = await this.queryBus.execute<CopilotCheckpointGetTupleQuery, CheckpointTuple | undefined>(
            new CopilotCheckpointGetTupleQuery({
                thread_id,
                checkpoint_ns: '',
                checkpoint_id: query.checkpoint_id
            })
        )
        if (!tuple) {
            throw new NotFoundException(
                t('server-ai:Error.ThreadStateNotFound', { defaultValue: 'No saved state was found for this thread.' })
            )
        }
        return transformThreadState(tuple)
    }

    @Post(':thread_id/state')
    async updateThreadState(
        @Param('thread_id') thread_id: string,
        @Body() state: components['schemas']['ThreadStateUpdate']
    ) {
        throw new UnimplementedException()
    }

    @Post(':thread_id/history')
    async getThreadHistory(
        @Param('thread_id') thread_id: string,
        @Body()
        body: {
            limit: number
            before?: string
        }
    ) {
        throw new UnimplementedException()
    }

    @Post(':thread_id/copy')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.CreateConversation)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async copyThread(
        @Param('thread_id') thread_id: string,
        @Body(
            new ZodValidationPipe(
                threadCopySchema,
                () => new BadRequestException(t('server-ai:Error.ThreadCopyRequestInvalid'))
            )
        )
        body: CopyConversationThreadInput = {}
    ) {
        const access = await this.ensureThreadAccess(thread_id, 'contribute')
        await assertSideChatCopy(this.authorization, access, body)
        if (!this.conversationThreadService) throw new UnimplementedException()
        const thread = await this.conversationThreadService.copyThread(thread_id, body)
        const { ThreadDTO } = await import('./dto/thread.dto')
        return new ThreadDTO(thread.conversation, {}, thread)
    }

    // Runs: A run is an invocation of a graph / assistant on a thread. It updates the state of the thread.

    @Get(':thread_id/runs')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async getThreadRuns(
        @Param('thread_id') thread_id: string,
        @Query('limit') limit: number,
        @Query('offset') offset: number
    ) {
        await this.ensureThreadAccess(thread_id)
        const result = await this.queryBus.execute(
            new FindAgentExecutionsQuery({
                where: {
                    threadId: thread_id,
                    parentId: IsNull()
                },
                take: limit,
                skip: offset
            })
        )

        return result.items.map(transformRun)
    }

    /**
     * Create run in background, return run immediately.
     *
     * @param thread_id
     * @param body
     * @returns
     */
    @Post(':thread_id/runs')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async createRun(@Param('thread_id') thread_id: string, @Body() body: components['schemas']['RunCreateStateful']) {
        const { stream, execution } = await this.commandBus.execute(new RunCreateStreamCommand(thread_id, body))
        stream.subscribe({
            error: (err) => {
                console.error('Error in run stream in background:', err)
            }
        })
        return transformRun(execution)
    }

    /**
     * Create run and stream messages back to client.
     *
     * @param res
     * @param thread_id
     * @param body
     * @returns
     */
    @Header('content-type', 'text/event-stream')
    @Header('Connection', 'keep-alive')
    @Post(':thread_id/runs/stream')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Chat)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async runStream(
        @Req() req: Request,
        @Res() res: Response,
        @Param('thread_id') thread_id: string,
        @Body() body: components['schemas']['RunCreateStateful'],
        @Headers('last-event-id') lastEventId?: string
    ) {
        try {
            const { stream, execution, streamTransport } = await this.commandBus.execute(
                new RunCreateStreamCommand(thread_id, body)
            )
            // @Res owns this response: admission completes before any SSE headers are flushed.
            if (!res.headersSent && !res.destroyed && !res.writableEnded) {
                res.setHeader('Content-Location', `/api/ai/threads/${thread_id}/runs/${execution.id}`)
            }
            if (streamTransport === 'direct') {
                startSseHeartbeat(res)
                writeSseResponse(req, res, this.presentRunStream(stream, thread_id, req))
                return
            }
            const owner = buildSseConnectionOwner(req, {
                mode: 'create',
                lastEventId
            })
            let producerDone = false
            const { connectionId, stream: sseStream } = await this.redisSseStreamService.createSseStream({
                threadId: thread_id,
                runId: execution.id,
                lastEventId,
                mode: 'create',
                // If Redis lost the segment or its final marker, allow the reader to request reconciliation.
                isRunFinished: async () => producerDone,
                owner
            })

            res.on('close', () => {
                this.redisSseStreamService.releaseConnection(thread_id, execution.id, connectionId).catch(() => null)
            })

            // Capture the cursor before starting the producer, including fast initial events.
            stream.subscribe({
                error: (err) => {
                    producerDone = true
                    console.error('Error in run stream:', err)
                },
                complete: () => {
                    producerDone = true
                }
            })
            startSseHeartbeat(res)
            writeSseResponse(req, res, this.presentRunStream(sseStream, thread_id, req))
        } catch (error) {
            console.error('Error starting run stream:')
            console.error(error)
            throw error
        }
    }

    /**
     * Create run and wait for it to complete, then return the final message.
     *
     * @param thread_id
     * @param body
     * @returns
     */
    @Post(':thread_id/runs/wait')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async runWait(@Param('thread_id') thread_id: string, @Body() body: components['schemas']['RunCreateStateful']) {
        const { stream, execution } = await this.commandBus.execute<
            RunCreateStreamCommand,
            { stream: Observable<MessageEvent>; execution: IXpertAgentExecution }
        >(new RunCreateStreamCommand(thread_id, body))
        const messageAppendContextTracker = createMessageAppendContextTracker()
        return lastValueFrom(
            stream.pipe(
                filter((event) => event.data.type === ChatMessageTypeEnum.MESSAGE),
                reduce(
                    (acc, event) => {
                        const { messageContext } = messageAppendContextTracker.resolve({
                            incoming: event.data.data,
                            fallbackSource: 'run_wait',
                            fallbackStreamId: execution.id
                        })

                        acc.content = appendMessagePlainText(acc.content, event.data.data, messageContext)
                        return acc
                    },
                    {
                        content: ''
                    }
                ),
                map((data) => ({
                    role: 'ai',
                    content: data.content
                }))
            )
        )
    }

    /**
     * Join existing run stream (supports Last-Event-ID resume).
     *
     * @param res
     * @param thread_id
     * @param run_id
     * @param lastEventId
     * @returns
     */
    @Header('content-type', 'text/event-stream')
    @Header('Connection', 'keep-alive')
    @UseInterceptors(ThreadReadDiagnosticsInterceptor)
    @Get(':thread_id/runs/:run_id/stream')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Sse()
    async joinRunStream(
        @Req() req: Request,
        @Res() res: Response,
        @Param('thread_id') thread_id: string,
        @Param('run_id') run_id: string,
        @Headers('last-event-id') lastEventId?: string,
        @Headers('x-xpert-display-snapshot') displaySnapshot?: string
    ) {
        const execution = await this.ensureThreadRunAccess(thread_id, run_id)
        if (lastEventId && !/^\d+-\d+$/.test(lastEventId)) {
            throw new BadRequestException(t('server-ai:Error.InvalidStreamCursor'))
        }
        const owner = buildSseConnectionOwner(req, {
            mode: 'join',
            lastEventId
        })
        const { connectionId, stream } = await this.redisSseStreamService.createSseStream({
            threadId: thread_id,
            runId: run_id,
            lastEventId,
            mode: 'join',
            requireReplayStart: true,
            ...(displaySnapshot === '1' && !usesRuntimePresentation()
                ? { snapshotScope: { tenantId: execution.tenantId, organizationId: execution.organizationId } }
                : {}),
            isRunFinished: async () => {
                const run = await this.ensureThreadRunAccess(thread_id, run_id)
                return !['pending', 'running'].includes(run.status)
            },
            owner
        })

        res.on('close', () => {
            this.redisSseStreamService.releaseConnection(thread_id, run_id, connectionId).catch(() => null)
        })

        startSseHeartbeat(res)
        return this.presentRunStream(stream, thread_id, req)
    }

    @UseInterceptors(ThreadReadDiagnosticsInterceptor)
    @Get(':thread_id/runs/:run_id/status')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async getThreadRunStatus(@Param('thread_id') threadId: string, @Param('run_id') runId: string) {
        await this.ensureThreadAccess(threadId)
        const execution = await this.queryBus.execute(new GetAgentExecutionRunStatusQuery(runId))
        if (execution.threadId !== threadId) throw new ForbiddenException()
        return {
            run_id: execution.id,
            thread_id: execution.threadId,
            assistant_id: execution.xpertId,
            created_at: execution.createdAt.toISOString(),
            updated_at: execution.updatedAt.toISOString(),
            status: execution.status,
            metadata: {
                agentRun: {
                    id: execution.id,
                    status: execution.status,
                    elapsedTime: execution.elapsedTime,
                    error:
                        execution.error && usesRuntimePresentation()
                            ? runtimePresentationError(execution.error)
                            : execution.error,
                    businessOutcome: execution.businessOutcome ?? undefined,
                    updatedAt: execution.updatedAt.toISOString(),
                    endedAt: execution.completedAt?.toISOString()
                }
            }
        }
    }

    @UseInterceptors(ThreadReadDiagnosticsInterceptor)
    @Get(':thread_id/runs/:run_id')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async getThreadRun(@Param('thread_id') thread_id: string, @Param('run_id') run_id: string) {
        await this.ensureThreadAccess(thread_id)
        const execution = await this.queryBus.execute(new GetAgentExecutionRunSummaryQuery(run_id))
        if (execution.threadId !== thread_id) {
            throw new ForbiddenException()
        }
        const { controlView } = await this.queryBus.execute(new ReadThreadControlViewQuery(thread_id))
        const run = transformRun(execution)
        const worker = runtimeSubAgentIdentity(execution.metadata)?.worker
        if (worker?.returnMode === 'async') {
            const progress = await this.queryBus.execute(
                new WorkerProgressQuery(run_id, thread_id, usesRuntimePresentation())
            )
            if (progress)
                return {
                    ...run,
                    controlView,
                    metadata: {
                        ...run.metadata,
                        agentRun: { ...toAgentRunSummary(execution), worker: { ...worker, ...progress } }
                    }
                }
        }
        return { ...run, controlView }
    }

    @Post(':thread_id/runs/:run_id/cancel')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async cancelThreadRun(
        @Param('thread_id') thread_id: string,
        @Param('run_id') run_id: string,
        @Query('action') action?: string
    ) {
        const execution = await this.ensureThreadRunAccess(thread_id, run_id, 'contribute')
        if (action === 'force') {
            if (!this.threadRunControl || execution.metadata?.invocationKind === 'external_assistant')
                throw new UnimplementedException()
            return this.threadRunControl.forceStop(thread_id, run_id)
        }
        if (execution.metadata?.invocationKind === 'external_assistant') {
            return this.commandBus.execute(new CancelExternalAssistantCommand(execution))
        }
        // Cancel the run
        try {
            return await this.commandBus.execute(
                new CancelConversationCommand({
                    threadId: thread_id,
                    executionId: run_id
                })
            )
        } catch (error) {
            console.error('Error cancelling conversation:', error)
            throw error
        }
    }

    @Post(':thread_id/runs/:run_id/pause')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @HttpCode(HttpStatus.ACCEPTED)
    async pauseRun(@Param('thread_id') threadId: string, @Param('run_id') runId: string) {
        await this.ensureThreadRunAccess(threadId, runId, 'contribute')
        if (!this.threadRunControl) throw new UnimplementedException()
        // Ignore legacy request bodies: a display snapshot cannot prevent cancellation or pause.
        return publicRunControl(await this.threadRunControl.requestPause(threadId, runId))
    }

    @Delete(':thread_id/display-pause/:pause_id')
    @HttpCode(HttpStatus.NO_CONTENT)
    async releaseDisplayPause(@Param('thread_id') threadId: string, @Param('pause_id') pauseId: string) {
        await this.ensureThreadAccess(threadId, 'contribute')
        if (!this.threadRunControl) throw new UnimplementedException()
        await this.threadRunControl.releaseDisplayPause(threadId, pauseId)
    }

    @Post(':thread_id/runs/:run_id/resume')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async resumeRun(
        @Param('thread_id') threadId: string,
        @Param('run_id') runId: string,
        @Body() body: { pauseId?: string }
    ) {
        const source = await this.ensureThreadRunAccess(threadId, runId, 'contribute')
        if (!this.threadRunControl) throw new UnimplementedException()
        if (!body?.pauseId || typeof body.pauseId !== 'string')
            throw new BadRequestException(
                t('server-ai:Error.PauseTokenRequired', { defaultValue: 'A pause token is required.' })
            )
        const { stream, execution } = await this.commandBus.execute(
            new RunCreateStreamCommand(
                threadId,
                {
                    assistant_id: source.xpertId,
                    stream_mode: ['values'],
                    stream_subgraphs: true,
                    on_disconnect: 'continue',
                    multitask_strategy: 'reject',
                    if_not_exists: 'reject',
                    input: { action: 'resume', target: { executionId: runId }, decision: { type: 'confirm' } }
                },
                { executionId: runId, pauseId: body.pauseId }
            )
        )
        stream.subscribe({ error: (error) => this.#logger.error(error) })
        return transformRun(execution)
    }

    // Others
    @Get(':thread_id/context-usage')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async getThreadContextUsage(@Param('thread_id') threadId: string, @Query('agentKey') agentKey?: string) {
        await this.ensureThreadAccess(threadId)
        return await this.queryBus.execute(new GetThreadContextUsageQuery(threadId, agentKey))
    }

    @Get(':thread_id/usage')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async getThreadUsage(
        @Param('thread_id') threadId: string,
        @Query('start') start: string,
        @Query('end') end?: string
    ) {
        await this.ensureThreadAccess(threadId)
        const endHour = end ?? formatInUTC0(new Date(), USAGE_HOUR_FORMAT)
        return await this.queryBus.execute(new CopilotUserUsageQuery({ start, end: endHour, threadId }))
    }

    private async ensureThreadAccess(threadId: string, operation: ChatConversationAccessOperation = 'read') {
        const conversation = await this.queryBus.execute(new AssertChatConversationAccessQuery({ threadId }, operation))
        const assistantId = await assertPublicXpertSessionConversationAccess(conversation, this.queryBus)
        return { conversation, assistantId }
    }

    private async ensureThreadRunAccess(
        threadId: string,
        runId: string,
        operation: ChatConversationAccessOperation = 'read'
    ) {
        await this.ensureThreadAccess(threadId, operation)
        const execution = await this.queryBus.execute<XpertAgentExecutionOneQuery, IXpertAgentExecution>(
            new XpertAgentExecutionOneQuery(runId)
        )
        if (execution.threadId !== threadId) {
            throw new ForbiddenException()
        }
        return execution
    }
}

function transformRun(execution: TAgentExecutionRunSummary) {
    return {
        run_id: execution.id,
        thread_id: execution.threadId,
        assistant_id: execution.xpertId,
        created_at: execution.createdAt.toISOString(),
        updated_at: execution.updatedAt.toISOString(),
        status: execution.status,
        metadata: {
            ...(usesRuntimePresentation() ? {} : execution.metadata),
            agentRun: toAgentRunSummary(execution)
        } as Metadata
    } as Run
}

function transformThreadState(tuple: CheckpointTuple) {
    return {
        values: tuple.checkpoint.channel_values,
        checkpoint: tuple.config.configurable,
        parent_checkpoint: tuple.parentConfig?.configurable,
        metadata: tuple.metadata as Metadata,
        created_at: tuple.checkpoint.ts
    } as ThreadState
}

function buildSseConnectionOwner(
    req: Request,
    options: Pick<SseConnectionOwnerCandidate, 'mode' | 'lastEventId'>
): SseConnectionOwnerCandidate {
    return {
        mode: options.mode,
        requestId: readHeader(req, 'x-request-id'),
        userId: readRequestUserId(req),
        ip: readRequestIp(req),
        forwardedFor: readHeader(req, 'x-forwarded-for'),
        userAgent: readHeader(req, 'user-agent'),
        origin: readHeader(req, 'origin'),
        referer: readHeader(req, 'referer'),
        method: req.method,
        endpoint: req.originalUrl || req.url,
        lastEventId: options.lastEventId?.trim() || null
    }
}

function readHeader(req: Request, name: string) {
    const value = req.headers[name]
    if (Array.isArray(value)) {
        const first = value.find((item) => item?.trim())
        return first?.trim() || null
    }
    return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readRequestIp(req: Request) {
    return (
        readHeader(req, 'cf-connecting-ip') ||
        readHeader(req, 'x-real-ip') ||
        req.ip ||
        req.socket?.remoteAddress ||
        null
    )
}

function readRequestUserId(req: Request) {
    const user = (req as Request & { user?: Partial<IUser> }).user
    if (typeof user?.id === 'string' && user.id.trim()) {
        return user.id.trim()
    }
    return null
}
