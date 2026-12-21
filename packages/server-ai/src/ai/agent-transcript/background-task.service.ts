import { HttpException, Injectable, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import {
    executionObservationAvatarSchema,
    type BackgroundTaskSummary,
    type IChatConversation,
    type IChatMessage
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource, In, IsNull } from 'typeorm'
import { z } from 'zod/v3'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { AssertChatConversationAccessQuery } from '../../chat-conversation/queries/conversation-assert-access.query'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { visibleChatMessage } from '../../chat-message/message-envelope'
import { publicTaskTitle } from '../../shared/agent/delegation-title'
import { avatarForChat } from '../../shared/avatar'
import { RunDisplaySnapshotStore } from '../../shared/stream/display-snapshot/display-snapshot.store'
import { XpertAgent } from '../../xpert-agent/xpert-agent.entity'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { assertPublicXpertSessionConversationAccess } from '../../authorization/assistant-conversation-access'
import { runtimeContentPart } from '../runtime-presentation'
import { transcriptPage, TranscriptItem, BackgroundQuery } from './agent-transcript'

const origin = z.object({
    assistantId: z.string().uuid(),
    conversationId: z.string().uuid(),
    threadId: z.string().min(1).optional(),
    executionId: z.string().uuid().optional(),
    title: z.string(),
    attempt: z.number().int().positive()
})
type Source = { conversation: IChatConversation; threadId: string }
type Row = {
    id: string
    threadId: string
    conversationId: string
    projectId?: string
    xpertId: string
    agentKey?: string
    executorId?: string
    status: string
    createdAt: Date
    updatedAt: Date
    origin: unknown
    verdict?: string
    attempt?: string
}
const address = "job.metadata #> '{correlation,attributes,backgroundTask}'"
const live = (status: string) => status === 'running' || status === 'pending'

/** A job is a root in its own conversation. Only an explicit origin may add it to another timeline. */
export function resolveOrigin(source: Source, value: unknown) {
    const result = origin.safeParse(value)
    if (!result.success) return
    const link = result.data
    if (
        link.conversationId !== source.conversation.id ||
        link.assistantId !== source.conversation.xpertId ||
        (link.threadId ?? source.conversation.threadId) !== source.threadId
    )
        return
    const title = publicTaskTitle(link.title)
    if (title) return { ...link, title }
}

const publicTool = z.object({
    category: z.literal('Tool'),
    toolPresentation: z.literal('redacted'),
    title: z.string().optional(),
    tool: z.string().optional(),
    status: z.string().optional()
})
const verdictSchema = z.enum(['accepted', 'already_completed', 'not_claimed', 'blocked', 'failed', 'incomplete'])

function executorAvatar(value: unknown) {
    const parsed = executionObservationAvatarSchema.safeParse(value)
    if (!parsed.success) return
    const { url, background, emoji } = parsed.data
    if (!url && !emoji?.id && !background) return
    return avatarForChat({ url, background, emoji: emoji?.id ? { id: emoji.id, unified: emoji.unified } : undefined })
}

/** Never project the launch prompt, internal reasoning, raw tool arguments, nested calls or actionable widgets. */
export function jobTranscript(id: string, messages: { id?: string; content?: IChatMessage['content'] }[]) {
    const items: TranscriptItem[] = []
    for (const message of messages) {
        const parts =
            typeof message.content === 'string' ? [{ type: 'text' as const, text: message.content }] : message.content
        if (!Array.isArray(parts)) continue
        for (const part of parts) {
            if (!part || typeof part !== 'object') continue
            if ('executionId' in part && part.executionId && part.executionId !== id) continue
            const visible = runtimeContentPart(part)
            if (!visible || (visible.type !== 'text' && visible.type !== 'component')) continue
            const tool = visible.type === 'component' ? publicTool.safeParse(visible.data) : null
            if (tool && !tool.success) continue
            const content = tool?.success
                ? [{ type: 'component' as const, id: visible.id, data: tool.data }]
                : [visible]
            const seq = items.length + 1
            items.push({ id: message.id + ':' + seq, firstSeq: seq, seq, role: 'assistant', content })
        }
    }
    return items
}

@Injectable()
export class BackgroundTaskService {
    constructor(
        private readonly db: DataSource,
        private readonly queries: QueryBus,
        private readonly snapshots: RunDisplaySnapshotStore
    ) {}

    private async authorized(source: Source, target?: { id: string; conversationId?: string; threadId?: string }) {
        const { conversation, threadId } = source
        const actor = RequestContext.currentUserId()
        const audience = RequestContext.currentApiPrincipal()?.resourceScope
        if (
            !actor ||
            !conversation.xpertId ||
            !conversation.tenantId ||
            conversation.from === 'job' ||
            (conversation.purpose && conversation.purpose !== 'private')
        )
            return []
        const org = conversation.organizationId ?? IsNull()
        const query = this.db
            .getRepository(XpertAgentExecution)
            .createQueryBuilder('job')
            .innerJoin(
                ChatConversation,
                'dest',
                'dest.threadId = job.threadId AND dest.xpertId = job.xpertId AND dest.tenantId = job.tenantId AND dest.organizationId IS NOT DISTINCT FROM job.organizationId'
            )
            // A branch record, when present, must resolve to this exact private job conversation.
            .leftJoin(
                ChatConversationThread,
                'branch',
                'branch.threadId = job.threadId AND branch.tenantId = job.tenantId AND branch.organizationId IS NOT DISTINCT FROM job.organizationId'
            )
            // Both the primary Agent and team members can execute a job. A removed Agent must not hide its history.
            .leftJoin(
                XpertAgent,
                'executor',
                'executor.key = job.agentKey AND (executor.teamId = job.xpertId OR executor.xpertId = job.xpertId) ' +
                    'AND executor.tenantId = job.tenantId AND executor.organizationId IS NOT DISTINCT FROM job.organizationId'
            )
            .where({ tenantId: conversation.tenantId, organizationId: org, parentId: IsNull() })
            .andWhere(
                "dest.from = 'job' AND dest.purpose = 'private' AND job.metadata ->> 'from' = 'job' AND dest.createdById = :actor",
                { actor }
            )
            .andWhere('(branch.id IS NULL OR branch.conversationId = dest.id)')
            .andWhere('dest.id <> :source', { source: conversation.id })
            .select('job.id', 'id')
            .addSelect('dest.id', 'conversationId')
            .addSelect('dest.projectId', 'projectId')
            .addSelect('dest.xpertId', 'xpertId')
            .addSelect('job.threadId', 'threadId')
            .addSelect('job.agentKey', 'agentKey')
            .addSelect('executor.id', 'executorId')
            .addSelect('job.status', 'status')
            .addSelect('job.createdAt', 'createdAt')
            .addSelect('job.updatedAt', 'updatedAt')
            .addSelect(address, 'origin')
            .addSelect("job.metadata #>> '{businessOutcome,status}'", 'verdict')
            .addSelect("job.metadata #>> '{correlation,attributes,sequence}'", 'attempt')
            .orderBy('job.createdAt', 'ASC')
            .addOrderBy('job.id', 'ASC')
        if (target) {
            if (!z.string().uuid().safeParse(target.id).success) return []
            query.andWhere('job.id = :id', { id: target.id })
        } else {
            query.andWhere(address + " ->> 'conversationId' = CAST(:source AS text)")
        }
        const jobs = await query.getRawMany<Row>()
        const candidates = jobs.flatMap((row) => {
            if (
                (audience?.kind === 'assistant' && row.xpertId !== audience.xpertId) ||
                (target?.conversationId && target.conversationId !== row.conversationId) ||
                (target?.threadId && target.threadId !== row.threadId)
            )
                return []
            const link = resolveOrigin(source, row.origin)
            if (link) return [{ row, link }]
            // An explicit task-manager selection may open a job in this same Assistant project.
            // Do not infer a source for it or discover unrelated jobs through the activity channel.
            if (
                row.origin == null &&
                target?.conversationId === row.conversationId &&
                target.threadId === row.threadId &&
                conversation.projectId &&
                row.projectId === conversation.projectId &&
                row.xpertId === conversation.xpertId
            )
                return [{ row, link: undefined }]
            return []
        })
        if (!candidates.length) return []
        const scope = { tenantId: conversation.tenantId, organizationId: org }
        const anchors = new Map<string, string>()
        if (candidates.some(({ link }) => link?.executionId)) {
            const executions = await this.db.getRepository(XpertAgentExecution).find({
                where: { ...scope, threadId },
                select: ['id', 'parentId']
            })
            const parents = new Map(executions.map((item) => [item.id, item.parentId]))
            const roots = executions.filter((item) => !item.parentId).map((item) => item.id)
            const messages = await this.db.getRepository(ChatMessage).find({
                where: {
                    ...scope,
                    conversationId: conversation.id,
                    role: 'ai',
                    executionId: In(roots),
                    historicalAgentRuns: IsNull(),
                    messageEnvelope: visibleChatMessage()
                },
                select: ['id', 'executionId', 'createdInThreadId'],
                order: { createdAt: 'ASC', id: 'ASC' }
            })
            for (const message of messages)
                if (!message.createdInThreadId || message.createdInThreadId === threadId)
                    anchors.set(message.executionId, message.id)
            for (const { link } of candidates) {
                const child = link?.executionId
                if (!child) continue
                let root = child
                const visited = new Set<string>()
                while (parents.get(root) && !visited.has(root)) {
                    visited.add(root)
                    root = parents.get(root)
                }
                if (anchors.has(root)) anchors.set(child, anchors.get(root))
            }
        }
        // SQL has checked tenant, organization, owner, purpose and thread for every row. The remaining
        // private-read policy depends on the project and Assistant. Never reuse grants across polls.
        const grants = new Map<string, boolean>()
        const result: BackgroundTaskSummary[] = []
        const executors = new Map<string, string>()
        for (const { row, link } of candidates) {
            if (link?.executionId && !anchors.has(link.executionId)) continue
            const key = JSON.stringify([row.projectId, row.xpertId])
            if (!grants.has(key)) {
                try {
                    const dest: IChatConversation = await this.queries.execute(
                        new AssertChatConversationAccessQuery(
                            {
                                id: row.conversationId,
                                threadId: row.threadId,
                                projectId: row.projectId ?? IsNull(),
                                ...scope
                            },
                            'read'
                        )
                    )
                    await assertPublicXpertSessionConversationAccess(dest, this.queries)
                    grants.set(
                        key,
                        dest.createdById === actor &&
                            dest.xpertId === row.xpertId &&
                            dest.id === row.conversationId &&
                            dest.threadId === row.threadId &&
                            (dest.projectId ?? null) === (row.projectId ?? null) &&
                            dest.purpose === 'private'
                    )
                } catch (error) {
                    if (!(error instanceof HttpException) || ![401, 403, 404].includes(error.getStatus())) throw error
                    grants.set(key, false)
                }
            }
            if (!grants.get(key)) continue
            if (row.executorId) executors.set(row.id, row.executorId)
            const snapshot =
                !target && live(row.status)
                    ? await this.snapshots.read(scopeFor(conversation), row.threadId, row.id)
                    : undefined
            const verdict = verdictSchema.safeParse(row.verdict)
            result.push({
                id: row.id,
                threadId: row.threadId,
                conversationId: row.conversationId,
                status: row.status,
                title: link?.title ?? publicTaskTitle(row.agentKey) ?? 'Task',
                attempt:
                    link?.attempt ??
                    (Number.isSafeInteger(Number(row.attempt)) && Number(row.attempt) > 0 ? Number(row.attempt) : 1),
                createdAt: row.createdAt.toISOString(),
                updatedAt: row.updatedAt.toISOString(),
                transcriptVersion: row.updatedAt.getTime() + (snapshot?.revision ?? 0),
                ...(link?.executionId
                    ? { sourceExecutionId: link.executionId, anchorMessageId: anchors.get(link.executionId) }
                    : {}),
                ...(verdict.success ? { businessOutcome: { status: verdict.data } } : {})
            })
        }
        // An embedded avatar can be much larger than a summary. Fetch it once per authorized executor.
        if (executors.size) {
            const agents = await this.db.getRepository(XpertAgent).find({
                where: { ...scope, id: In([...new Set(executors.values())]) },
                select: ['id', 'avatar']
            })
            const avatars = new Map(agents.map((agent) => [agent.id, executorAvatar(agent.avatar)]))
            for (const task of result) {
                const avatar = avatars.get(executors.get(task.id))
                if (avatar) task.avatar = avatar
            }
        }
        return result
    }

    discover(source: Source) {
        return this.authorized(source)
    }

    async read(source: Source, id: string, query: BackgroundQuery) {
        const [run] = await this.authorized(source, {
            id,
            conversationId: query.targetConversationId,
            threadId: query.targetThreadId
        })
        if (!run) throw new NotFoundException()
        const records = await this.db.getRepository(ChatMessage).find({
            where: {
                tenantId: source.conversation.tenantId,
                organizationId: source.conversation.organizationId ?? IsNull(),
                conversationId: run.conversationId,
                role: 'ai',
                executionId: id,
                historicalAgentRuns: IsNull(),
                messageEnvelope: visibleChatMessage()
            },
            select: ['id', 'content', 'createdInThreadId'],
            order: { createdAt: 'ASC', id: 'ASC' }
        })
        const messages = records.filter((item) => !item.createdInThreadId || item.createdInThreadId === run.threadId)
        const snapshot = live(run.status)
            ? await this.snapshots.read(scopeFor(source.conversation), run.threadId, id)
            : undefined
        const current = snapshot?.messages.filter((m) => m.executionId === id)
        return {
            run: snapshot ? { ...run, transcriptVersion: run.transcriptVersion + snapshot.revision } : run,
            ...transcriptPage(jobTranscript(id, current?.length ? current : messages), query)
        }
    }
}

function scopeFor(conversation: IChatConversation) {
    return { tenantId: conversation.tenantId, organizationId: conversation.organizationId }
}
