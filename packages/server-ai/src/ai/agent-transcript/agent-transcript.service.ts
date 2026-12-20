// Only expand executions reachable from visible, authorized root messages.
// A copied branch is a sealed record and cannot be used to look up the source run.
import { IChatConversation, TChatAgentRunSummary, TMessageContentComplex } from '@xpert-ai/contracts'
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { DataSource, In, IsNull, Not } from 'typeorm'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { visibleChatMessage } from '../../chat-message/message-envelope'
import { RunDisplaySnapshotStore } from '../../shared/stream/display-snapshot/display-snapshot.store'
import { WorkerProgressQuery } from '../../xpert-agent/dynamic-subagents/queries/index'
import type { WorkerProgressHandler } from '../../xpert-agent/dynamic-subagents/queries/handlers/worker-progress.handler'
import { ConversationAgentRunsService } from '../conversation-agent-runs.service'
import { runtimeContentPart, usesRuntimePresentation } from '../runtime-presentation'
import {
    activityPreview,
    ListQuery,
    transcriptItems,
    TranscriptItem,
    transcriptPage,
    TranscriptQuery
} from './agent-transcript'

type Progress = Awaited<ReturnType<WorkerProgressHandler['execute']>>
type Context = { conversation: Pick<IChatConversation, 'tenantId' | 'organizationId' | 'id'>; threadId: string }
type Source = { id: string; content?: ChatMessage['content'] }
type Entry = { root: string; run: TChatAgentRunSummary; runs: TChatAgentRunSummary[] }

function scope({ conversation }: Context) {
    return {
        tenantId: conversation.tenantId,
        organizationId: conversation.organizationId ?? IsNull(),
        conversationId: conversation.id,
        role: 'ai' as const,
        messageEnvelope: visibleChatMessage()
    }
}

function summary(run: TChatAgentRunSummary, items: TranscriptItem[], version = 0) {
    const { inputs: _inputs, ...safe } = run
    const transcriptVersion = Math.max(version, items.at(-1)?.seq ?? 0)
    for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i]
        if (item.role === 'user') continue
        const at =
            item.seq > 1e15 ? new Date(Math.floor(item.seq / 1000)).toISOString() : run.updatedAt || run.createdAt
        const lastActivity = activityPreview(item.content[0], at)
        if (lastActivity) return { ...safe, transcriptVersion, lastActivity }
    }
    return { ...safe, transcriptVersion }
}

function inputItem(run: TChatAgentRunSummary): TranscriptItem[] {
    const value = run.inputs
    const text =
        typeof value === 'string'
            ? value
            : value && typeof value === 'object' && 'input' in value && typeof value.input === 'string'
              ? value.input
              : ''
    return text ? [{ id: run.id + ':input', firstSeq: 1, seq: 1, role: 'user', content: [{ type: 'text', text }] }] : []
}

@Injectable()
export class AgentTranscriptService {
    constructor(
        private readonly db: DataSource,
        private readonly summaries: ConversationAgentRunsService,
        private readonly snapshots: RunDisplaySnapshotStore,
        private readonly queries: QueryBus
    ) {}

    private async entries(context: Context) {
        const messages = await this.db.getRepository(ChatMessage).find({
            where: { ...scope(context), executionId: Not(IsNull()), historicalAgentRuns: IsNull() },
            select: ['id', 'executionId', 'role', 'createdInThreadId'],
            order: { createdAt: 'ASC', id: 'ASC' }
        })
        const byMessage = await this.summaries.forMessages(messages, [context.threadId], true)
        const entries = new Map<string, Entry>()
        for (const message of messages) {
            const runs = byMessage.get(message.id) ?? []
            for (const run of runs) {
                if (run.invocationKind && run.parentId && !entries.has(run.id))
                    entries.set(run.id, { root: message.executionId, run, runs })
            }
        }
        return entries
    }

    private async sources(context: Context, entries: Entry[]) {
        const byRoot = new Map<string, Source[]>()
        const roots = new Set(entries.map((e) => e.root))
        if (!roots.size) return byRoot
        const records = await this.db.getRepository(ChatMessage).find({
            where: { ...scope(context), executionId: In([...roots]), historicalAgentRuns: IsNull() },
            select: ['id', 'executionId', 'content', 'status', 'createdInThreadId'],
            order: { createdAt: 'ASC', id: 'ASC' }
        })
        const restricted = usesRuntimePresentation()
        for (const record of records) {
            if (record.createdInThreadId && record.createdInThreadId !== context.threadId) continue
            const bucket = byRoot.get(record.executionId) ?? []
            bucket.push({ id: record.id, content: record.content })
            byRoot.set(record.executionId, bucket)
        }
        for (const [root, group] of byRoot) {
            const entry = entries.find((e) => e.root === root)
            if (
                entry.runs.some((r) => r.isRoot && ['running', 'pending', 'interrupted'].includes(r.status)) ||
                group.some((m) => !m.content)
            ) {
                const snapshot = await this.snapshots.read(
                    { tenantId: context.conversation.tenantId, organizationId: context.conversation.organizationId },
                    context.threadId,
                    root
                )
                for (const message of group) {
                    const current = snapshot?.messages.find((m) => m.id === message.id && m.executionId === root)
                    if (
                        current?.content &&
                        (!message.content || entry.runs.some((r) => r.isRoot && r.status === 'running'))
                    )
                        message.content = current.content
                }
            }
            for (const message of group) {
                if (!restricted || !Array.isArray(message.content)) continue
                message.content = message.content.flatMap((part) => {
                    const visible = runtimeContentPart(part)
                    if (!visible) return []
                    // Preserve only server-owned ordering fields after redaction.
                    return [
                        {
                            ...visible,
                            ...('transcriptSeq' in part ? { transcriptSeq: part.transcriptSeq } : {}),
                            ...('transcriptFirstSeq' in part ? { transcriptFirstSeq: part.transcriptFirstSeq } : {})
                        }
                    ]
                })
            }
        }
        return byRoot
    }

    private async background(context: Context, run: TChatAgentRunSummary, page: TranscriptQuery, latest = false) {
        const { after, limit } = page
        const input = !latest && after === 0 ? inputItem(run) : []
        const progress: Progress = await this.queries.execute(
            new WorkerProgressQuery(run.id, context.threadId, usesRuntimePresentation(), {
                after: Math.max(0, after - 1),
                limit: Math.max(1, limit - input.length),
                latest
            })
        )
        if (!progress) throw new ForbiddenException()
        const items: TranscriptItem[] = progress.items
            .map((item): TranscriptItem => {
                const part: TMessageContentComplex =
                    item.kind === 'message'
                        ? { type: 'text', text: item.text }
                        : {
                              type: 'component',
                              id: item.id,
                              data: {
                                  category: 'Tool',
                                  title: item.name,
                                  tool: item.name,
                                  status:
                                      item.status === 'succeeded'
                                          ? 'success'
                                          : item.status === 'failed'
                                            ? 'error'
                                            : item.status
                              }
                          }
                return {
                    id: run.id + ':worker:' + item.id,
                    firstSeq: item.firstSeq + 1,
                    seq: item.seq + 1,
                    role: 'assistant',
                    content: [part]
                }
            })
            .sort((a, b) => a.seq - b.seq)
        const nextCursor = progress.nextCursor + 1
        const info = summary(
            { ...run, worker: { ...run.worker, notification: progress.notification } },
            items,
            nextCursor
        )
        if (info.lastActivity && progress.items.length)
            info.lastActivity.createdAt =
                progress.items.find((item) => item.seq === items.at(-1).seq - 1)?.observedAt ??
                info.lastActivity.createdAt
        return {
            run: info,
            items: [...input, ...items].slice(0, limit),
            nextCursor: input.length === limit ? 1 : nextCursor,
            hasMore: progress.hasMore || input.length + items.length > limit,
            incomplete: progress.incomplete
        }
    }

    async list(context: Context, query: ListQuery) {
        const entries = [...(await this.entries(context)).values()].filter(
            (e) => !query.invocationKind || e.run.invocationKind === query.invocationKind
        )
        const selected = entries.slice(query.after, query.after + query.limit)
        const sources = await this.sources(
            context,
            selected.filter((e) => e.run.worker?.returnMode !== 'async')
        )
        const items = await Promise.all(
            selected.map(async ({ run, root, runs }) => {
                if (run.worker?.returnMode === 'async') {
                    try {
                        return (await this.background(context, run, { after: 0, limit: 1 }, true)).run
                    } catch (error) {
                        if (!(error instanceof ForbiddenException)) throw error
                        return summary(run, [])
                    }
                }
                return summary(run, transcriptItems(sources.get(root) ?? [], runs, run.id))
            })
        )
        const nextCursor = query.after + items.length
        return { items, nextCursor, hasMore: nextCursor < entries.length }
    }

    async read(context: Context, id: string, query: TranscriptQuery) {
        const entry = (await this.entries(context)).get(id)
        if (!entry) throw new NotFoundException()
        const { run, root, runs } = entry
        if (run.worker?.returnMode === 'async') return this.background(context, run, query)
        const sources = await this.sources(context, [entry])
        const items = [...inputItem(run), ...transcriptItems(sources.get(root) ?? [], runs, id)]
        return { run: summary(run, items), ...transcriptPage(items, query) }
    }
}
