import { withRunWriter } from '../../../chat-conversation/thread-run-writer'
import { applyRuntimeInputPolicy } from '../../runtime-input-policy'
import { randomUUID } from 'node:crypto'
import { legacyThreadGraphRevision } from '../../../chat-conversation/thread-graph-revision'
import { recoveryConflict } from '../../../chat-conversation/recovery/recovery-error'
import { resumeTargetDenied } from '../../../chat-conversation/resolve-resume-target'
import { resolveRetryInputCheckpointId } from '../../../chat-conversation/recovery/retry-checkpoint'
import { accessCheckpoint } from '../../../mcp-consumer/discovery/access-resume'
import { assertInvocationResume } from '../../../agent-invocation/invocation-resume'
import { DesktopShellAuthService } from '../../../desktop-shell/desktop-shell-auth.service'
import { getErrorMessage } from '@xpert-ai/plugin-sdk'
import {
    IChatConversation,
    IEnvironment,
    ProjectSelection,
    TAgentExecutionMetadata,
    TChatCheckpointReference,
    TChatRequest as TChatRequestV2,
    XpertAgentExecutionStatusEnum
} from '@xpert-ai/contracts'
import { TChatRequest as ChatKitLegacyRequest } from '@xpert-ai/chatkit-types'
import {
    clearContextProject,
    projectSelectionSchema,
    resolveSendProjectSelection
} from '../../projects/project-selection'
import { BadRequestException, Logger, Optional } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler, QueryBus } from '@nestjs/cqrs'
import { isNil, omitBy } from 'lodash'
import { map } from 'rxjs/operators'
import { Observable } from 'rxjs'
import { t } from 'i18next'
import z from 'zod'
import { ChatConversationUpsertCommand } from '../../../chat-conversation/commands/upsert.command'
import { ChatConversationThreadService } from '../../../chat-conversation/conversation-thread.service'
import {
    ThreadRunControlService,
    threadGraphRevision,
    threadControlConflict
} from '../../../chat-conversation/thread-run-control.service'
import { GetXpertWorkflowQuery, TXpertWorkflowQueryOutput } from '../../../xpert/queries'
import { GetChatConversationQuery } from '../../../chat-conversation/queries/conversation-get.query'
import { AssertChatConversationAccessQuery } from '../../../chat-conversation/queries/conversation-assert-access.query'
import {
    EnvironmentService,
    getContextEnvState,
    mergeEnvironmentWithEnvState,
    mergeRuntimeContextWithEnv
} from '../../../environment'
import { PublishedXpertAccessService, XpertPrincipalService } from '../../../xpert'
import { XpertChatCommand } from '../../../xpert/commands/chat.command'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands/upsert.command'
import { AssertXpertAgentExecutionAccessQuery } from '../../../xpert-agent-execution/queries'
import { XpertProjectService } from '../../../xpert-project'
import { ConversationProjectService } from '../../../xpert-project/services/conversation-project.service'
import { RunCreateStreamCommand } from '../run-create-stream.command'
import { assertPublicXpertSessionConversationAccess } from '../../../authorization/assistant-conversation-access'
import { getTrustedApiChatSource } from '../../api-chat-source'
import { serializeRunStreamPayload } from '../../../shared/stream/'
import {
    applyAssistantScope,
    bindConversationProjectIfUnbound,
    bindConversationAssistantIfUnbound,
    resolveAssistantForRequest
} from '../../assistant-request-context'

type LegacyTChatRequest = ChatKitLegacyRequest & { projectSelection?: ProjectSelection }

const humanInputSchema = z.object({}).passthrough()

const stateSchema = z.record(z.any())

const interruptPatchSchema = z
    .object({
        agentKey: z.string().optional(),
        toolCalls: z.array(z.any()).optional(),
        update: z.any().optional()
    })
    .passthrough()

const resumeDecisionSchema = z
    .object({
        type: z.union([z.literal('confirm'), z.literal('reject')]),
        payload: z.any().optional()
    })
    .passthrough()

const targetSchema = z
    .object({
        aiMessageId: z.string().optional(),
        executionId: z.string().optional()
    })
    .passthrough()

const sendChatRequestSchema = z
    .object({
        action: z.literal('send'),
        conversationId: z.string().optional(),
        projectId: z.string().optional(),
        projectSelection: projectSelectionSchema.optional(),
        environmentId: z.string().optional(),
        sandboxEnvironmentId: z.string().optional(),
        message: z
            .object({
                clientMessageId: z.string().optional(),
                input: humanInputSchema
            })
            .passthrough(),
        state: stateSchema.optional()
    })
    .passthrough()

const resumeChatRequestSchema = z
    .object({
        action: z.literal('resume'),
        conversationId: z.string().optional(),
        target: targetSchema,
        decision: resumeDecisionSchema,
        patch: interruptPatchSchema.optional(),
        state: stateSchema.optional()
    })
    .passthrough()

const retryChatRequestSchema = z
    .object({
        action: z.literal('retry'),
        conversationId: z.string().optional(),
        source: targetSchema,
        environmentId: z.string().optional(),
        sandboxEnvironmentId: z.string().optional()
    })
    .passthrough()

const followUpChatRequestSchema = z
    .object({
        action: z.literal('follow_up'),
        conversationId: z.string().optional(),
        mode: z.union([z.literal('queue'), z.literal('steer')]),
        message: z
            .object({
                clientMessageId: z.string().optional(),
                input: humanInputSchema
            })
            .passthrough(),
        target: targetSchema.optional(),
        state: stateSchema.optional()
    })
    .passthrough()

const chatRequestSchema = z.discriminatedUnion('action', [
    sendChatRequestSchema,
    resumeChatRequestSchema,
    retryChatRequestSchema,
    followUpChatRequestSchema
])

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeRunStreamMessage(message: MessageEvent): MessageEvent {
    const payload = message.data
    const nextPayload = serializeRunStreamPayload(payload)

    if (nextPayload !== payload) {
        return {
            ...message,
            data: nextPayload
        }
    }

    return message
}

function isLegacyChatRequest(input: unknown): input is LegacyTChatRequest {
    return (
        isRecord(input) &&
        !('action' in input) &&
        ('input' in input ||
            'confirm' in input ||
            'command' in input ||
            'retry' in input ||
            'executionId' in input ||
            'agentKey' in input ||
            'sandboxEnvironmentId' in input)
    )
}

function toLegacyResumeDecision(input: LegacyTChatRequest) {
    return omitBy(
        {
            type: input.confirm === false ? 'reject' : 'confirm',
            payload: input.command?.resume
        },
        isNil
    )
}

function toLegacyInterruptPatch(input: LegacyTChatRequest) {
    const patch = omitBy(
        {
            agentKey: input.command?.agentKey ?? input.agentKey,
            toolCalls: input.command?.toolCalls,
            update: input.command?.update
        },
        isNil
    )

    return Object.keys(patch).length ? patch : undefined
}

function normalizeLegacyChatRequest(
    input: LegacyTChatRequest,
    options?: { isConversationBusy?: boolean }
): Record<string, unknown> {
    const followUpMode = (input as LegacyTChatRequest & { followUpMode?: 'queue' | 'steer' }).followUpMode

    if (followUpMode && options?.isConversationBusy) {
        return omitBy(
            {
                action: 'follow_up',
                conversationId: input.conversationId,
                mode: followUpMode,
                target: omitBy(
                    {
                        aiMessageId: input.id,
                        executionId: input.executionId
                    },
                    isNil
                ),
                message: omitBy(
                    {
                        clientMessageId: input.id,
                        input: input.input
                    },
                    isNil
                ),
                state: input.state
            },
            isNil
        )
    }

    if (input.retry) {
        return omitBy(
            {
                action: 'retry',
                conversationId: input.conversationId,
                environmentId: input.environmentId,
                sandboxEnvironmentId: input.sandboxEnvironmentId,
                source: omitBy(
                    {
                        aiMessageId: input.id,
                        executionId: input.executionId
                    },
                    isNil
                )
            },
            isNil
        )
    }

    if (input.confirm !== undefined || input.command !== undefined || input.executionId !== undefined) {
        return omitBy(
            {
                action: 'resume',
                conversationId: input.conversationId,
                target: omitBy(
                    {
                        aiMessageId: input.id,
                        executionId: input.executionId
                    },
                    isNil
                ),
                decision: toLegacyResumeDecision(input),
                patch: toLegacyInterruptPatch(input),
                state: input.state
            },
            isNil
        )
    }

    return omitBy(
        {
            action: 'send',
            conversationId: input.conversationId,
            projectId: input.projectId,
            projectSelection: input.projectSelection,
            environmentId: input.environmentId,
            sandboxEnvironmentId: input.sandboxEnvironmentId,
            agentKey: input.agentKey,
            message: omitBy(
                {
                    clientMessageId: input.id,
                    input: input.input
                },
                isNil
            ),
            state: input.state
        },
        isNil
    )
}

function normalizeRunCreateInput(input: unknown, options?: { isConversationBusy?: boolean }): unknown {
    if (!isRecord(input)) {
        return input
    }

    if (isLegacyChatRequest(input)) {
        return normalizeLegacyChatRequest(input, options)
    }

    if (!input.action) {
        return {
            ...input,
            action: 'send'
        }
    }

    return input
}

function getChatRequestEnvironmentId(chatRequest: TChatRequestV2): string | undefined {
    if (chatRequest.action === 'send' || chatRequest.action === 'retry') {
        return chatRequest.environmentId
    }

    return undefined
}

function getRunCreateContext(context: unknown): Record<string, unknown> | undefined {
    if (!isRecord(context)) {
        return undefined
    }

    return context
}

function getContextProjectId(context?: Record<string, unknown>): string | undefined {
    const direct = typeof context?.projectId === 'string' ? context.projectId : undefined
    const env = isRecord(context?.env) ? context.env : undefined
    const nested = typeof env?.projectId === 'string' ? env.projectId : undefined
    return (direct ?? nested)?.trim() || undefined
}

export function validateRunCreateInput(
    input: LegacyTChatRequest | TChatRequestV2 | unknown,
    conversation: IChatConversation
): TChatRequestV2 {
    const parsed = chatRequestSchema.safeParse(
        normalizeRunCreateInput(input, {
            isConversationBusy: conversation?.status === 'busy'
        })
    )
    if (!parsed.success) {
        throw new BadRequestException(
            parsed.error.issues.map(({ message, path }) => `${path.join('.')}: ${message}`).join('; ')
        )
    }

    if (parsed.data.conversationId && parsed.data.conversationId !== conversation.id) {
        throw new BadRequestException(
            t('server-ai:Error.RunConversationMismatch', {
                defaultValue: 'The requested conversation does not match the thread conversation'
            })
        )
    }

    return {
        ...parsed.data,
        conversationId: parsed.data.conversationId ?? conversation.id
    } as TChatRequestV2
}

@CommandHandler(RunCreateStreamCommand)
export class RunCreateStreamHandler implements ICommandHandler<RunCreateStreamCommand> {
    readonly #logger = new Logger(RunCreateStreamHandler.name)

    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly environmentService: EnvironmentService,
        private readonly publishedXpertAccessService: PublishedXpertAccessService,
        private readonly xpertPrincipalService?: XpertPrincipalService,
        @Optional() private readonly projectService?: XpertProjectService,
        @Optional() private readonly conversationThreadService?: ChatConversationThreadService,
        @Optional() private readonly threadRunControl?: ThreadRunControlService,
        @Optional() private readonly desktopShellAuth?: DesktopShellAuthService,
        @Optional() private readonly conversationProjects?: ConversationProjectService
    ) {}

    private async resolveRequestEnvironment(
        xpert: { environmentId?: string | null },
        chatRequest: TChatRequestV2,
        runtimeContext: Record<string, unknown> | undefined
    ): Promise<IEnvironment | undefined> {
        const environmentId = getChatRequestEnvironmentId(chatRequest) ?? xpert.environmentId ?? undefined

        let environment: IEnvironment | undefined
        if (environmentId) {
            environment = await this.environmentService.findOneForRuntime(environmentId)
        }

        return mergeEnvironmentWithEnvState(environment, getContextEnvState(runtimeContext))
    }

    public async execute(command: RunCreateStreamCommand) {
        const chatSource = getTrustedApiChatSource()
        const threadId = command.threadId
        const runCreate = applyRuntimeInputPolicy(command.runCreate)

        // Resolve the runtime thread independently from its owning conversation.
        const conversationThread = this.conversationThreadService
            ? await this.conversationThreadService.requireByThreadId(threadId)
            : null
        let conversation =
            conversationThread?.conversation ??
            (await this.queryBus.execute(new GetChatConversationQuery({ threadId })))
        await assertPublicXpertSessionConversationAccess(conversation, this.queryBus)
        await this.queryBus.execute(new AssertChatConversationAccessQuery({ id: conversation.id }, 'contribute'))
        const xpert = await resolveAssistantForRequest(
            runCreate.assistant_id,
            this.publishedXpertAccessService,
            this.xpertPrincipalService
        )
        const chatRequest = validateRunCreateInput(runCreate.input, {
            ...conversation,
            status: conversationThread?.status ?? conversation.status
        })
        if (
            chatRequest.action === 'follow_up' &&
            ['pausing', 'paused'].includes(conversationThread?.status ?? conversation.status)
        ) {
            throw threadControlConflict(
                'ThreadIsPaused',
                'Resume or stop the paused workflow before sending a follow-up.'
            )
        }
        let runtimeContext = getRunCreateContext(runCreate.context)
        if (chatRequest.action === 'send') {
            const selection = resolveSendProjectSelection(
                chatRequest,
                conversation,
                xpert,
                getContextProjectId(runtimeContext)
            )
            chatRequest.projectId = selection.projectId
            chatRequest.projectSelection = selection.selection
            if (selection.selection) runtimeContext = clearContextProject(runtimeContext)
        }

        let referencedExecutionId =
            chatRequest.action === 'retry'
                ? chatRequest.source.executionId
                : chatRequest.action === 'resume' || chatRequest.action === 'follow_up'
                  ? chatRequest.target?.executionId
                  : undefined
        if (chatRequest.action === 'resume' && !referencedExecutionId) {
            const messages = this.conversationThreadService
                ? (await this.conversationThreadService.findVisibleMessages(threadId)).items
                : (conversation.messages ?? [])
            const target = messages.find(
                (message) => message.id === chatRequest.target.aiMessageId && message.role === 'ai'
            )
            if (!target?.executionId) throw resumeTargetDenied()
            referencedExecutionId = target.executionId
            chatRequest.target.executionId = referencedExecutionId
        }
        if (chatRequest.action === 'retry' && !referencedExecutionId) {
            const messages = this.conversationThreadService
                ? (await this.conversationThreadService.findVisibleMessages(threadId)).items
                : (conversation.messages ?? [])
            const source = chatRequest.source.aiMessageId
                ? messages.find((message) => message.id === chatRequest.source.aiMessageId && message.role === 'ai')
                : [...messages].reverse().find((message) => message.role === 'ai')
            if (!source?.executionId)
                throw recoveryConflict('conversation_recovery_unavailable', source?.error ?? conversation.error)
            referencedExecutionId = source.executionId
            chatRequest.source = { aiMessageId: source.id, executionId: source.executionId }
        }
        const referencedExecution = referencedExecutionId
            ? await this.queryBus.execute(
                  new AssertXpertAgentExecutionAccessQuery(referencedExecutionId, 'contribute', threadId)
              )
            : null

        // Reject an unrecoverable retry before claims, execution creation or scope mutation.
        if (chatRequest.action === 'retry') {
            const workflow = await this.queryBus.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
                new GetXpertWorkflowQuery(xpert.id, referencedExecution.agentKey, false)
            )
            await resolveRetryInputCheckpointId(
                this.queryBus,
                threadId,
                referencedExecution.checkpointNs,
                referencedExecution.checkpointId,
                {
                    execution: referencedExecution,
                    requestedCheckpointId: chatRequest.checkpointId,
                    graphRevision: threadGraphRevision(
                        workflow.graph,
                        referencedExecution.metadata?.recovery?.graphRevision,
                        workflow.agent?.team
                    )
                }
            )
        }

        if (command.resumePaused && this.threadRunControl) {
            runtimeContext = await this.threadRunControl.getResumeContext(
                threadId,
                command.resumePaused.executionId,
                command.resumePaused.pauseId
            )
        }

        // Backfill legacy threads independently with a compare-and-set update.
        conversation = await bindConversationAssistantIfUnbound(
            this.commandBus,
            conversation,
            xpert,
            this.publishedXpertAccessService
        )
        // Project scope is persisted before streaming and then treated as the
        // sole trusted source for runtime files and nested Agent execution.
        const requestedProjectId = chatRequest.action === 'send' ? chatRequest.projectId : undefined
        if (
            chatRequest.action === 'send' &&
            !requestedProjectId &&
            !conversation.projectId &&
            chatRequest.projectSelection?.mode !== 'none' &&
            xpert.options?.workspaceScope?.onMissing === 'confirm'
        ) {
            if (!this.conversationProjects) throw new BadRequestException('Project conversations are unavailable')
            conversation = await this.conversationProjects.awaitConfirmation(conversation)
        }
        if (
            chatRequest.action === 'send' &&
            !requestedProjectId &&
            !conversation.projectId &&
            chatRequest.projectSelection?.mode !== 'none' &&
            xpert.options?.workspaceScope?.onMissing === 'create'
        ) {
            if (!this.conversationProjects) {
                throw new BadRequestException(
                    t('server-ai:Error.ProjectConversationUnavailable', {
                        defaultValue: 'Project conversations are unavailable'
                    })
                )
            }
            conversation = await this.conversationProjects.prepare(conversation, xpert)
        }
        const effectiveProjectId = conversation.projectId ?? requestedProjectId
        if (effectiveProjectId) {
            if (!this.projectService) {
                throw new BadRequestException(
                    t('server-ai:Error.ProjectConversationUnavailable', {
                        defaultValue: 'Project conversations are unavailable'
                    })
                )
            }
            // This must execute while RequestContext still represents the real
            // human actor, before the assistant technical principal is applied.
            await this.projectService.assertRuntimeAccess(effectiveProjectId, xpert.id)
        }
        conversation = await bindConversationProjectIfUnbound(this.commandBus, conversation, requestedProjectId)
        if (
            xpert.options?.workspaceScope?.mode === 'project-required' &&
            !conversation.projectId &&
            !(
                xpert.options?.workspaceScope?.onMissing === 'confirm' &&
                conversation.options?.projectCreation?.status === 'awaiting_confirmation'
            )
        ) {
            throw new BadRequestException('This Assistant requires a Project workspace')
        }
        if (chatRequest.action === 'send' && conversation.projectId) {
            // Replace transient request scope with the authorized persisted id.
            chatRequest.projectId = conversation.projectId
        }
        if (chatRequest.action === 'send' && chatRequest.projectSelection?.mode === 'none') {
            if (!this.conversationProjects) {
                throw new BadRequestException(
                    t('server-ai:Error.ProjectConversationUnavailable', {
                        defaultValue: 'Project conversations are unavailable'
                    })
                )
            }
            conversation = await this.conversationProjects.selectNone(conversation)
        }

        if (runtimeContext?.desktopShellGrantId !== undefined) {
            if (!this.desktopShellAuth) throw new BadRequestException(t('server-ai:DesktopShell.DEVICE_OFFLINE'))
            await this.desktopShellAuth.bindForRun(runtimeContext.desktopShellGrantId, threadId, runCreate.assistant_id)
        }

        applyAssistantScope(xpert)
        const environment = await this.resolveRequestEnvironment(xpert, chatRequest, runtimeContext)

        // Persist the sandbox option only when the request changes it.
        if (
            chatRequest.action === 'send' &&
            chatRequest.sandboxEnvironmentId &&
            conversation.options?.sandboxEnvironmentId !== chatRequest.sandboxEnvironmentId
        ) {
            conversation.options = {
                ...(conversation.options || {}),
                sandboxEnvironmentId: chatRequest.sandboxEnvironmentId
            }
            await this.commandBus.execute(new ChatConversationUpsertCommand(conversation))
        }

        // Input decisions are authorized and claimed atomically by shared chat admission.
        // Claiming here first would erase input_wait and reject the same resume downstream.
        const inputResume = chatRequest.action === 'resume' && !command.resumePaused
        const ownsRunClaim = chatRequest.action !== 'follow_up' && !inputResume
        const resumeClaimId = command.resumePaused ? randomUUID() : undefined
        let resumeCheckpoint: TChatCheckpointReference | undefined
        let writer: ReturnType<ThreadRunControlService['captureWriter']>
        if (command.resumePaused && this.threadRunControl) {
            const workflow = await this.queryBus.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
                new GetXpertWorkflowQuery(xpert.id, referencedExecution.agentKey, false)
            )
            resumeCheckpoint = await this.threadRunControl.claimResume(
                threadId,
                command.resumePaused.executionId,
                command.resumePaused.pauseId,
                threadGraphRevision(workflow.graph, undefined, workflow.agent?.team),
                legacyThreadGraphRevision(workflow.graph),
                resumeClaimId
            )
        } else if (ownsRunClaim && this.conversationThreadService) {
            if (!this.threadRunControl) throw threadControlConflict('RunNotActive', 'This run is no longer active.')
            writer = await this.threadRunControl.prepareWriter(threadId, randomUUID())
            await this.conversationThreadService.claimForRun(
                threadId,
                this.threadRunControl.reservation(writer),
                conversation.projectId ?? null,
                referencedExecutionId
            )
        }
        let execution = chatRequest.action === 'follow_up' || inputResume ? referencedExecution : null

        let stream: Observable<MessageEvent>
        try {
            if (command.mcpResume) {
                if (chatRequest.action !== 'resume') throw resumeTargetDenied()
                await accessCheckpoint(this.queryBus, threadId, command.mcpResume.widgetId, command.mcpResume)
            }
            if (command.invocationResume) {
                await assertInvocationResume(this.queryBus, threadId, chatRequest.action, command.invocationResume)
            }
            if (!execution) {
                execution = await this.commandBus.execute(
                    new XpertAgentExecutionUpsertCommand(
                        omitBy(
                            {
                                id:
                                    chatRequest.action === 'resume' && !command.resumePaused
                                        ? chatRequest.target.executionId
                                        : chatRequest.action === 'follow_up'
                                          ? chatRequest.target?.executionId
                                          : writer?.binding.executionId,
                                threadId,
                                type: referencedExecution?.type,
                                ...(command.resumePaused
                                    ? {
                                          metadata: {
                                              resumedFromExecutionId: command.resumePaused.executionId
                                          } satisfies TAgentExecutionMetadata
                                      }
                                    : {}),
                                status: XpertAgentExecutionStatusEnum.RUNNING
                            },
                            isNil
                        )
                    )
                )
            }

            if (!execution?.id) {
                throw new BadRequestException('Execution ID could not be resolved')
            }

            if (command.resumePaused) {
                writer = await this.threadRunControl.bindResumedExecution(
                    threadId,
                    command.resumePaused.pauseId,
                    execution.id,
                    resumeClaimId
                )
            } else if (ownsRunClaim) {
                const context = mergeRuntimeContextWithEnv(runtimeContext, environment)
                if (writer) await this.threadRunControl.start(threadId, execution.id, context, false, writer)
                else writer = await this.threadRunControl?.start(threadId, execution.id, context)
            }

            stream = await withRunWriter(writer, () =>
                this.commandBus.execute<XpertChatCommand, Observable<MessageEvent>>(
                    new XpertChatCommand(chatRequest, {
                        xpertId: xpert.id,
                        threadId,
                        isDerivedThread: conversation.threadId !== threadId,
                        ...chatSource,
                        execution:
                            chatRequest.action === 'resume' && !command.resumePaused ? undefined : { id: execution.id },
                        ...(resumeCheckpoint ? { resumeCheckpoint } : {}),
                        ...(runtimeContext ? { context: runtimeContext } : {}),
                        environment,
                        sandboxEnvironmentId: conversation.options?.sandboxEnvironmentId,
                        projectId: conversation.projectId,
                        streamPersistence: {
                            transport: 'redis-stream',
                            snapshotOwner: this.threadRunControl?.displaySnapshotOwner?.(threadId, execution.id),
                            snapshotScope: {
                                tenantId: conversation.tenantId,
                                organizationId: conversation.organizationId
                            },
                            threadId,
                            runId: execution.id
                        }
                    })
                )
            )
        } catch (error) {
            // A failed execution insert or status update must not strand a committed reservation.
            // Paused resumes have their own rollback to the original checkpoint below.
            if (ownsRunClaim && writer && !command.resumePaused) {
                await this.threadRunControl.finishAdmission(writer, getErrorMessage(error)).catch(() => undefined)
                throw error
            }
            if (execution?.id && ownsRunClaim) {
                await withRunWriter(writer, () =>
                    this.commandBus.execute(
                        new XpertAgentExecutionUpsertCommand({
                            id: execution.id,
                            status: XpertAgentExecutionStatusEnum.ERROR,
                            error: getErrorMessage(error)
                        })
                    )
                )
            }
            if (command.resumePaused) {
                await this.threadRunControl?.releaseResume(
                    threadId,
                    command.resumePaused.executionId,
                    command.resumePaused.pauseId,
                    resumeClaimId
                )
            } else if (ownsRunClaim && this.conversationThreadService) {
                const ownedId = writer?.binding.executionId ?? execution?.id
                if (ownedId && this.threadRunControl) {
                    await this.threadRunControl.finish(
                        threadId,
                        ownedId,
                        'error',
                        getErrorMessage(error),
                        undefined,
                        writer
                    )
                } else {
                    await this.conversationThreadService.updateRuntimeState(threadId, 'error', getErrorMessage(error))
                }
            }
            throw error
        }
        const normalizedStream = stream.pipe(map((message) => normalizeRunStreamMessage(message)))

        if (chatRequest.action === 'follow_up') {
            return {
                execution,
                stream: normalizedStream,
                streamTransport: 'direct' as const
            }
        }

        return {
            execution,
            stream: normalizedStream,
            streamTransport: 'redis' as const
        }
    }
}
