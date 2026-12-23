import { RUN_OWNER_KEY } from './thread-run-owner'
import { t } from 'i18next'
import { saveSideChatTitle } from './side-chat-title/save-title'
import { omit } from 'lodash'
import { assertAppPlatformRunCapacity } from './app-platform-run-capacity'
import {
    ChatThreadPurpose,
    filterMessageText,
    isRuntimeChatMessage,
    TChatConversationStatus,
    TSensitiveOperation
} from '@xpert-ai/contracts'
import { TenantOrganizationAwareCrudService } from '@xpert-ai/server-core'
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { QueryBus } from '@nestjs/cqrs'
import { v4 as uuidv4 } from 'uuid'
import {
    And,
    DataSource,
    EntityManager,
    Equal,
    FindOptionsOrder,
    FindOptionsWhere,
    In,
    IsNull,
    Repository
} from 'typeorm'
import { guardProducerWrite } from './thread-run-writer'
import { threadControlConflict, threadGraphRevision } from './thread-run-control.service'
import { recoveryConflict } from './recovery/recovery-error'
import { GetXpertWorkflowQuery, TXpertWorkflowQueryOutput } from '../xpert/queries/get-xpert-workflow.query'
import { ChatMessage } from '../chat-message/chat-message.entity'
import { CopilotCheckpoint } from '../copilot-checkpoint/copilot-checkpoint.entity'
import { CopilotCheckpointWrites } from '../copilot-checkpoint/writes/writes.entity'
import { ChatConversation } from './conversation.entity'
import { ChatConversationGoal } from './goal/conversation-goal.entity'
import { ChatConversationThread } from './conversation-thread.entity'
import { AssertProjectConversationAdmissionQuery } from '../xpert-project/queries/assert-project-conversation-admission.query'
import { readMessageAncestry } from '../chat-message/message-ancestry'
import { copiedParentId, resolveForkSnapshots } from './conversation-branch/branch-checkpoints'
import { JsonPlusSerializer } from '../copilot-checkpoint/serde'
import { SideChatForkService } from './side-chat-fork.service'
import type { CopyConversationThreadInput } from './thread-copy.schema'
export type { CopyConversationThreadInput } from './thread-copy.schema'

export type FindVisibleThreadMessagesOptions = {
    where?: FindOptionsWhere<ChatMessage>
    order?: FindOptionsOrder<ChatMessage>
    take?: number
    skip?: number
    relations?: string[]
    /** Display-only call events never enter model ancestry or fork checkpoints. */
    includeCallEvents?: boolean
    /** Runtime hydration/retries retain internal inputs; public history never requests this. */
    includeRuntimeMessages?: boolean
}

@Injectable()
export class ChatConversationThreadService extends TenantOrganizationAwareCrudService<ChatConversationThread> {
    constructor(
        @InjectRepository(ChatConversationThread)
        public readonly repository: Repository<ChatConversationThread>,
        @InjectRepository(ChatMessage)
        private readonly messageRepository: Repository<ChatMessage>,
        @InjectRepository(ChatConversation)
        private readonly conversationRepository: Repository<ChatConversation>,
        private readonly dataSource: DataSource,
        private readonly sideChats: SideChatForkService,
        private readonly queryBus: QueryBus
    ) {
        super(repository)
    }

    async ensurePrimary(conversation: ChatConversation): Promise<ChatConversationThread> {
        const existing = await this.findByThreadId(conversation.threadId)
        if (existing) return existing

        const latestMessage = await this.messageRepository.findOne({
            where: [
                { conversationId: conversation.id, createdInThreadId: conversation.threadId },
                { conversationId: conversation.id, createdInThreadId: IsNull() }
            ],
            order: { createdAt: 'DESC' },
            select: { id: true }
        })

        try {
            const created = await this.create({
                threadId: conversation.threadId,
                conversationId: conversation.id,
                headMessageId: latestMessage?.id ?? null,
                status: conversation.status ?? 'idle',
                error: conversation.error ?? null,
                operation: conversation.operation ?? null,
                metadata: { primary: true }
            })
            created.conversation = conversation
            return created
        } catch (error) {
            const concurrent = await this.findByThreadId(conversation.threadId)
            if (concurrent) return concurrent
            throw error
        }
    }

    async findByThreadId(threadId: string): Promise<ChatConversationThread | null> {
        const normalizedThreadId = this.normalizeThreadId(threadId)
        const result = await this.findAllInOrganizationOrTenant({
            where: { threadId: normalizedThreadId },
            relations: ['conversation'],
            take: 1
        })
        return result.items[0] ?? null
    }

    async requireByThreadId(threadId: string): Promise<ChatConversationThread> {
        const thread = await this.findByThreadId(threadId)
        if (thread) return thread

        const legacyConversation = await this.conversationRepository.findOne({
            where: { threadId: this.normalizeThreadId(threadId) }
        })
        if (legacyConversation) return this.ensurePrimary(legacyConversation)
        throw new NotFoundException(`Thread "${threadId}" not found`)
    }

    async resolve(threadId: string, conversation?: ChatConversation): Promise<ChatConversationThread> {
        const existing = await this.findByThreadId(threadId)
        if (existing) return existing
        if (conversation?.threadId === threadId) return this.ensurePrimary(conversation)
        throw new NotFoundException(`Thread "${threadId}" not found`)
    }

    /** Caller authorizes manage access; update only the label without clobbering runtime metadata. */
    async renameThread(threadId: string, title: string): Promise<ChatConversationThread> {
        const thread = await this.requireByThreadId(threadId)
        await this.repository
            .createQueryBuilder()
            .update()
            .set({
                metadata: () =>
                    `COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('title', CAST(:title AS text), 'titleSource', 'manual')`
            })
            .where({ id: thread.id, conversationId: thread.conversationId })
            .setParameter('title', title)
            .execute()
        thread.metadata = { ...thread.metadata, title, titleSource: 'manual' }
        return thread
    }

    async archiveSideChat(threadId: string, archived: boolean): Promise<ChatConversationThread> {
        const thread = await this.requireByThreadId(threadId)
        if (thread.metadata.purpose !== ChatThreadPurpose.SideChat)
            throw new BadRequestException(
                t('server-ai:Error.SideChatArchiveOnly', {
                    defaultValue: 'Only side-chat threads can be archived through this endpoint'
                })
            )
        await this.repository
            .createQueryBuilder()
            .update()
            .set({
                metadata: () =>
                    `COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('archived', CAST(:archived AS boolean))`
            })
            .where({ id: thread.id, conversationId: thread.conversationId })
            .setParameter('archived', archived)
            .execute()
        thread.metadata = { ...thread.metadata, archived }
        return thread
    }

    async listByConversation(conversationId: string): Promise<ChatConversationThread[]> {
        const result = await this.findAllInOrganizationOrTenant({
            where: { conversationId },
            order: { createdAt: 'ASC' }
        })
        return result.items
    }

    async copyThread(sourceThreadId: string, input: CopyConversationThreadInput = {}): Promise<ChatConversationThread> {
        const source = await this.requireByThreadId(sourceThreadId)
        if (input.mode === 'latest-sealed-reply') return this.sideChats.copy(source, input)
        const childThreadId = uuidv4()
        const editedMessage = input.beforeMessageId
            ? (await this.findVisibleMessages(sourceThreadId)).items.find(
                  (message) => message.id === input.beforeMessageId
              )
            : null
        if (
            input.beforeMessageId &&
            (!editedMessage || editedMessage.role !== 'human' || !editedMessage.inputCheckpoint)
        ) {
            throw threadControlConflict(
                'MessageCheckpointUnavailable',
                'This message has no saved input checkpoint and cannot be edited into a branch.'
            )
        }

        if (editedMessage) {
            const anchor = editedMessage.inputCheckpoint
            if (anchor.version !== 1 || !anchor.graphRevision || !source.conversation?.xpertId)
                throw recoveryConflict('conversation_recovery_unavailable', source.error, sourceThreadId)
            const workflow = await this.queryBus.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
                new GetXpertWorkflowQuery(source.conversation.xpertId)
            )
            if (
                threadGraphRevision(workflow.graph, anchor.graphRevision, workflow.agent?.team) !== anchor.graphRevision
            )
                throw recoveryConflict('conversation_graph_changed', source.error, sourceThreadId)
        }

        return this.dataSource.transaction(async (manager) => {
            const lockedSource = await manager.getRepository(ChatConversationThread).findOne({
                where: { id: source.id },
                lock: { mode: 'pessimistic_write' }
            })
            if (!lockedSource) throw new NotFoundException(`Thread "${sourceThreadId}" not found`)

            if (input.requestId) {
                // Raw() receives the unescaped alias path; Postgres folds it to lower case.
                const existing = await manager
                    .getRepository(ChatConversationThread)
                    .createQueryBuilder('thread')
                    .where('thread.parentThreadId = :parentThreadId', { parentThreadId: sourceThreadId })
                    .andWhere('thread.conversationId = :conversationId', { conversationId: source.conversationId })
                    .andWhere(`thread.metadata ->> 'forkRequestId' = :requestId`, { requestId: input.requestId })
                    .getOne()
                if (existing) {
                    if (existing.metadata.forkMode)
                        throw threadControlConflict(
                            'BranchRequestInvalid',
                            'Branch mode does not match the original request.'
                        )
                    if (
                        (existing.metadata.purpose === ChatThreadPurpose.MessageEdit
                            ? existing.forkedFromMessageId
                            : undefined) !== input.beforeMessageId
                    )
                        throw threadControlConflict(
                            'BranchRequestInvalid',
                            'Branch request does not match its source message.'
                        )
                    // Retrying a lost copy response never changes the selected branch.
                    existing.conversation = source.conversation
                    return existing
                }
            }

            if (!editedMessage && lockedSource.status !== 'idle') {
                throw new ConflictException('Only an idle thread can be copied')
            }

            const anchor = editedMessage?.inputCheckpoint
            const workingConversation = editedMessage
                ? await manager.getRepository(ChatConversation).findOne({
                      where: {
                          id: source.conversationId,
                          tenantId: source.tenantId,
                          organizationId: source.organizationId ?? IsNull()
                      },
                      lock: { mode: 'pessimistic_write' }
                  })
                : null
            if (editedMessage && !workingConversation) throw new NotFoundException('Conversation not found')
            const checkpointRepository = manager.getRepository(CopilotCheckpoint)
            const scope = {
                tenantId: lockedSource.tenantId ?? IsNull(),
                organizationId: lockedSource.organizationId ?? IsNull()
            }
            // Edits start immediately before their input. A bodyless idle copy starts at each namespace head.
            const roots = editedMessage
                ? anchor?.checkpoint
                    ? [anchor.checkpoint]
                    : []
                : (
                      await checkpointRepository
                          .createQueryBuilder('c')
                          .select(['c.thread_id', 'c.checkpoint_ns', 'c.checkpoint_id'])
                          .where({ ...scope, thread_id: lockedSource.threadId })
                          .distinctOn(['c.checkpoint_ns'])
                          .orderBy('c.checkpoint_ns', 'ASC')
                          .addOrderBy('c.checkpoint_id', 'DESC')
                          .getMany()
                  ).map((row) => ({
                      threadId: row.thread_id,
                      checkpointNs: row.checkpoint_ns,
                      checkpointId: row.checkpoint_id
                  }))
            const snapshots = await resolveForkSnapshots(
                checkpointRepository,
                new JsonPlusSerializer(),
                roots,
                lockedSource.tenantId,
                lockedSource.organizationId,
                new Set(roots.map((ref) => ref.threadId))
            )
            const thread = manager.getRepository(ChatConversationThread).create({
                threadId: childThreadId,
                conversationId: lockedSource.conversationId,
                parentThreadId: lockedSource.threadId,
                headMessageId: editedMessage ? (editedMessage.parentId ?? null) : (lockedSource.headMessageId ?? null),
                forkedFromMessageId: editedMessage?.id ?? lockedSource.headMessageId ?? null,
                status: 'idle',
                error: null,
                operation: null,
                metadata: {
                    purpose: ChatThreadPurpose.SideChat,
                    primary: false,
                    ...omit(input.metadata ?? {}, [
                        'editAdmission',
                        'forkGraphRevision',
                        'forkRequestId',
                        RUN_OWNER_KEY
                    ]),
                    ...(input.requestId ? { forkRequestId: input.requestId } : {}),
                    ...(editedMessage
                        ? {
                              purpose: ChatThreadPurpose.MessageEdit,
                              forkGraphRevision: anchor.graphRevision,
                              forkRequestId: input.requestId,
                              editAdmission: {
                                  version: 1,
                                  state: 'pending',
                                  workingThreadId: workingConversation.threadId,
                                  workingThreadRevision: workingConversation.workingThreadRevision ?? 0
                              }
                          }
                        : {})
                },
                tenantId: lockedSource.tenantId,
                organizationId: lockedSource.organizationId,
                createdById: lockedSource.createdById,
                updatedById: lockedSource.updatedById
            })
            const savedThread = await manager.save(thread)

            const checkpoints = Array.from(snapshots.values(), ({ row }) => row)
            if (checkpoints.length > 0) {
                await manager.save(
                    CopilotCheckpoint,
                    checkpoints.map((checkpoint) =>
                        manager.getRepository(CopilotCheckpoint).create({
                            thread_id: childThreadId,
                            checkpoint_ns: checkpoint.checkpoint_ns,
                            checkpoint_id: checkpoint.checkpoint_id,
                            parent_id: copiedParentId(checkpoint, snapshots),
                            type: checkpoint.type,
                            checkpoint: checkpoint.checkpoint,
                            metadata: checkpoint.metadata,
                            tenantId: checkpoint.tenantId,
                            organizationId: checkpoint.organizationId,
                            createdById: checkpoint.createdById,
                            updatedById: checkpoint.updatedById
                        })
                    )
                )
            }

            // A new input forks the completed state, never the old input's pending writes.
            const writes =
                editedMessage || !checkpoints.length
                    ? []
                    : await manager.getRepository(CopilotCheckpointWrites).find({
                          where: checkpoints.map((row) => ({
                              ...scope,
                              thread_id: row.thread_id,
                              checkpoint_ns: row.checkpoint_ns,
                              checkpoint_id: row.checkpoint_id
                          }))
                      })
            if (writes.length > 0) {
                await manager.save(
                    CopilotCheckpointWrites,
                    writes.map((write) =>
                        manager.getRepository(CopilotCheckpointWrites).create({
                            thread_id: childThreadId,
                            checkpoint_ns: write.checkpoint_ns,
                            checkpoint_id: write.checkpoint_id,
                            task_id: write.task_id,
                            idx: write.idx,
                            channel: write.channel,
                            type: write.type,
                            value: write.value,
                            tenantId: write.tenantId,
                            organizationId: write.organizationId,
                            createdById: write.createdById,
                            updatedById: write.updatedById
                        })
                    )
                )
            }

            const sourceGoal = editedMessage
                ? null
                : await manager.getRepository(ChatConversationGoal).findOne({
                      where: { conversationId: lockedSource.conversationId, threadId: lockedSource.threadId }
                  })
            if (sourceGoal) {
                await manager.save(
                    manager.getRepository(ChatConversationGoal).create({
                        conversationId: sourceGoal.conversationId,
                        threadId: childThreadId,
                        objective: sourceGoal.objective,
                        goalSpec: sourceGoal.goalSpec,
                        status: sourceGoal.status,
                        tokensUsed: sourceGoal.tokensUsed,
                        elapsedSeconds: sourceGoal.elapsedSeconds,
                        continuationCount: sourceGoal.continuationCount,
                        statusUpdatedAt: sourceGoal.statusUpdatedAt,
                        completedAt: sourceGoal.completedAt,
                        blockedAt: sourceGoal.blockedAt,
                        tenantId: sourceGoal.tenantId,
                        organizationId: sourceGoal.organizationId,
                        createdById: sourceGoal.createdById,
                        updatedById: sourceGoal.updatedById
                    })
                )
            }

            savedThread.conversation = workingConversation ?? source.conversation
            return savedThread
        })
    }

    async claimForRun(
        threadId: string,
        reserve: (manager: EntityManager, thread: ChatConversationThread) => Promise<void>,
        expectedProjectId?: string | null,
        recoveryExecutionId?: string
    ): Promise<ChatConversationThread> {
        const source = await this.requireByThreadId(threadId)
        if (source.metadata?.forkGraphRevision) {
            const workflow = await this.queryBus.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
                new GetXpertWorkflowQuery(source.conversation.xpertId)
            )
            if (
                threadGraphRevision(workflow.graph, source.metadata.forkGraphRevision, workflow.agent?.team) !==
                source.metadata.forkGraphRevision
            )
                throw recoveryConflict('conversation_graph_changed', source.error, source.parentThreadId)
        }
        return this.dataSource.transaction(async (manager) => {
            await assertAppPlatformRunCapacity(manager)
            const thread = await manager.getRepository(ChatConversationThread).findOne({
                where: { id: source.id },
                lock: { mode: 'pessimistic_write' }
            })
            if (!thread) throw new NotFoundException(`Thread "${threadId}" not found`)
            if (expectedProjectId !== undefined) {
                const persisted = await manager.findOneByOrFail(ChatConversation, { id: thread.conversationId })
                if (persisted.projectId)
                    await this.queryBus.execute(
                        new AssertProjectConversationAdmissionQuery(
                            manager,
                            { conversationId: persisted.id, threadId, projectId: persisted.projectId },
                            undefined,
                            { executionId: recoveryExecutionId }
                        )
                    )
                if ((persisted.projectId ?? null) !== expectedProjectId)
                    throw threadControlConflict(
                        'ConversationProjectChanged',
                        'Project changed before execution admission'
                    )
            }
            if (thread.runControl || thread.operation || ['busy', 'pausing', 'paused'].includes(thread.status))
                throw threadControlConflict(
                    'ThreadHasActiveOperation',
                    'Thread already has a running or paused operation.'
                )
            await reserve(manager, thread)
            thread.status = 'busy'
            thread.error = null
            thread.operation = null
            return manager.save(thread)
        })
    }

    async updateRuntimeState(
        threadId: string,
        status: TChatConversationStatus,
        error?: string | null,
        operation?: TSensitiveOperation | null
    ): Promise<void> {
        const thread = await this.requireByThreadId(threadId)
        // The operation is already validated JSON; avoid recursively expanding its message graph in TypeORM.
        await this.repository.manager
            .getRepository<
                Pick<ChatConversationThread, 'id' | 'status' | 'error'> & { operation?: object | null }
            >(ChatConversationThread)
            .update(thread.id, {
                status,
                error: error ?? null,
                operation: operation ?? null
            })
    }

    async advanceHead(threadId: string, messageId: string): Promise<void> {
        const thread = await this.requireByThreadId(threadId)
        const message = await this.messageRepository.findOne({
            where: { id: messageId, conversationId: thread.conversationId },
            select: { id: true, role: true, content: true, createdInThreadId: true, executionId: true }
        })
        if (!message) throw new NotFoundException(`Message "${messageId}" not found in thread conversation`)
        if (message.role === 'ai' && message.executionId) {
            await this.dataSource.transaction(async (manager) => {
                // Acquire the exclusive Thread lock first. A stale owner rolls back the head change.
                await manager.update(ChatConversationThread, thread.id, { headMessageId: message.id })
                await guardProducerWrite(manager, message.executionId, undefined, threadId)
            })
        } else await this.repository.update(thread.id, { headMessageId: message.id })
        if (
            message.role === 'ai' &&
            message.createdInThreadId === threadId &&
            thread.metadata.purpose === ChatThreadPurpose.SideChat &&
            thread.metadata.titleSource === 'default'
        ) {
            // A useful label is available even when model title generation is disabled.
            await this.saveFirstQuestionTitle(thread).catch(() =>
                Logger.warn('Could not save side-chat title; retaining the current label.', 'SideChatTitle')
            )
        }
    }

    private async saveFirstQuestionTitle(thread: ChatConversationThread) {
        const { items } = await this.findVisibleMessages(thread.threadId, {
            where: { createdInThreadId: thread.threadId, role: 'human' },
            order: { createdAt: 'ASC' },
            take: 1
        })
        const content = items[0]?.content
        const text = typeof content === 'string' ? content : content ? filterMessageText(content) : ''
        return saveSideChatTitle(this.repository, thread, text.replace(/\s+/g, ' ').trim().slice(0, 80), 'default')
    }

    async findVisibleMessages(
        threadId: string,
        options: FindVisibleThreadMessagesOptions = {}
    ): Promise<{ items: ChatMessage[]; total: number }> {
        const thread = await this.requireByThreadId(threadId)
        const path = thread.headMessageId
            ? await readMessageAncestry(this.messageRepository, thread, thread.headMessageId)
            : []
        if (options.includeCallEvents) {
            const calls = await this.messageRepository
                .createQueryBuilder('message')
                .select(['message.id', 'message.createdAt'])
                .where('message."conversationId" = :conversationId AND message."createdInThreadId" = :threadId', thread)
                .andWhere('message."tenantId" = :tenantId AND message."organizationId" = :organizationId', thread)
                .andWhere("message.content::jsonb -> 0 ->> 'type' = :type", { type: 'call_ended' })
                .orderBy('message.createdAt', 'ASC')
                .addOrderBy('message.id', 'ASC')
                .getMany()
            for (const call of calls) {
                const index = path.findIndex((message) => message.createdAt > call.createdAt)
                path.splice(index < 0 ? path.length : index, 0, call)
            }
        }
        const messageIds = path
            .filter((message) => options.includeRuntimeMessages || !isRuntimeChatMessage(message))
            .map((message) => message.id)
        if (messageIds.length === 0) return { items: [], total: 0 }

        const where: FindOptionsWhere<ChatMessage> = {
            ...(options.where ?? {}),
            conversationId: thread.conversationId,
            // Intersect the caller's filter with the authorized visible path.
            id:
                options.where?.id !== undefined
                    ? And(
                          In(messageIds),
                          typeof options.where.id === 'string' ? Equal(options.where.id) : options.where.id
                      )
                    : In(messageIds)
        }
        // Select the page by tree position before loading large message contents.
        const matching = new Set(
            (await this.messageRepository.find({ where, select: { id: true } })).map((message) => message.id)
        )
        const orderedIds = messageIds.filter((id) => matching.has(id))
        if (String(options.order?.createdAt).toUpperCase() === 'DESC') orderedIds.reverse()
        const offset = Math.max(0, options.skip ?? 0)
        const page = orderedIds.slice(
            offset,
            options.take === undefined ? undefined : offset + Math.max(0, options.take)
        )
        const items = page.length
            ? await this.messageRepository.find({
                  where: { ...where, id: In(page) },
                  relations: options.relations
              })
            : []
        const positions = new Map(page.map((id, index) => [id, index]))
        items.sort((left, right) => positions.get(left.id)! - positions.get(right.id)!)
        return { items, total: orderedIds.length }
    }

    async hydrateConversationMessages(conversation: ChatConversation, threadId: string): Promise<ChatConversation> {
        const thread = await this.requireByThreadId(threadId)
        const page = await this.findVisibleMessages(threadId, {
            includeRuntimeMessages: true,
            relations: ['attachments', 'fileAssets'],
            order: { createdAt: 'ASC' }
        })
        conversation.messages = page.items
        conversation.status = thread.status
        conversation.error = thread.error ?? undefined
        conversation.operation = thread.operation ?? undefined
        return conversation
    }

    private normalizeThreadId(threadId: string): string {
        const normalized = threadId?.trim()
        if (!normalized) throw new NotFoundException('Thread id is required')
        return normalized
    }
}
