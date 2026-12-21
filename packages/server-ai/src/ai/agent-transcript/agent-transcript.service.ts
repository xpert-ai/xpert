// Only expand executions reachable from visible, authorized root messages.
// A copied branch is a sealed record and cannot be used to look up the source run.
import { IChatConversation, TChatAgentRunSummary, TMessageContentComplex } from '@xpert-ai/contracts'
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { DataSource, In, IsNull, Not } from 'typeorm'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import { visibleChatMessage } from '../../chat-message/message-envelope'
import { RunDisplaySnapshotStore } from '../../shared/stream/display-snapshot/display-snapshot.store'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import type { WorkerPreview } from '../../xpert-agent/dynamic-subagents/queries/handlers/worker-summaries.handler'
import { WorkerProgressQuery, WorkerSummariesQuery } from '../../xpert-agent/dynamic-subagents/queries/index'
import type { WorkerProgressHandler } from '../../xpert-agent/dynamic-subagents/queries/handlers/worker-progress.handler'
import { agentNavigation } from './agent-navigation'
import { ConversationAgentRunsService } from '../conversation-agent-runs.service'
import { runtimeContentPart, usesRuntimePresentation } from '../runtime-presentation'
import {
    activityPreview,
    ListQuery,
    transcriptGroups,
    transcriptItems,
    TranscriptItem,
    transcriptPage,
    TranscriptQuery
} from './agent-transcript'

type Progress = Awaited<ReturnType<WorkerProgressHandler['execute']>>
type Context = { conversation: Pick<IChatConversation, 'tenantId' | 'organizationId' | 'id'>; threadId: string }
type Source = { id: string; content?: ChatMessage['content'] }
type Entry = { root: string; run: TChatAgentRunSummary; runs: TChatAgentRunSummary[] }

// Owned by exactly one subscription. Never share cached previews between viewers.
export type AgentDiscoveryCache = Map<string, { revision: string; items: TChatAgentRunSummary[] }>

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

    private async entries(context: Context, roots?: string[], includeInputs = true) {
        const messages = await this.db.getRepository(ChatMessage).find({
            where: { ...scope(context), executionId: roots ? In(roots) : Not(IsNull()), historicalAgentRuns: IsNull() },
            select: ['id', 'executionId', 'role', 'createdInThreadId'],
            order: { createdAt: 'ASC', id: 'ASC' }
        })
        const byMessage = await this.summaries.forMessages(messages, [context.threadId], true, includeInputs)
        const entries = new Map<string, Entry>()
        const messagesByRoot = new Map<string, Source[]>()
        for (const message of messages) {
            if (!byMessage.has(message.id)) continue
            const group = messagesByRoot.get(message.executionId) ?? []
            group.push({ id: message.id })
            messagesByRoot.set(message.executionId, group)
        }
        for (const [root, group] of messagesByRoot) {
            const runs = byMessage.get(group[0].id)
            const links = agentNavigation(runs, group, root)
            for (const run of runs) {
                if (run.invocationKind && run.parentId && !entries.has(run.id))
                    entries.set(run.id, { root, run: { ...run, ...links.get(run.id) }, runs })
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

    private async previews(context: Context, selected: Entry[]) {
        const local = selected.filter((e) => e.run.worker?.returnMode !== 'async' || !e.run.anchorMessageId)
        const sources = await this.sources(context, local)
        const previews = new Map<string, TChatAgentRunSummary>()
        const groups = new Map<string, Entry>()
        for (const entry of local) groups.set(entry.root, entry)
        for (const [root, group] of groups) {
            const messages = sources.get(root) ?? []
            const items = transcriptGroups(messages, group.runs)
            const links = agentNavigation(group.runs, messages, root)
            for (const run of group.runs) {
                if (run.invocationKind)
                    previews.set(run.id, summary({ ...run, ...links.get(run.id) }, items.get(run.id) ?? []))
            }
        }
        return selected.map(({ run }) => previews.get(run.id) ?? summary(run, []))
    }

    private async workers(context: Context, items: TChatAgentRunSummary[]) {
        const ids = items.filter((run) => run.worker?.returnMode === 'async').map((run) => run.id)
        if (!ids.length) return items
        const batch: Map<string, WorkerPreview> = await this.queries.execute(
            new WorkerSummariesQuery(ids, context.threadId, usesRuntimePresentation())
        )
        return items.map((run) => {
            const preview = batch.get(run.id)
            if (!preview) return run
            return {
                ...run,
                worker: {
                    ...run.worker,
                    notification: preview.notification,
                    continuationExecutionId: preview.continuationExecutionId
                },
                transcriptVersion: preview.transcriptVersion,
                lastActivity: preview.lastActivity
            }
        })
    }

    // Read only identities and revisions on an idle tick. Changed roots are projected
    // together, live roots also read the display snapshot before the next DB commit.
    async discover(context: Context, cache: AgentDiscoveryCache) {
        const { conversation, threadId } = context
        const [messages, executions] = await Promise.all([
            this.db.getRepository(ChatMessage).find({
                where: { ...scope(context), executionId: Not(IsNull()), historicalAgentRuns: IsNull() },
                select: ['id', 'executionId', 'createdInThreadId', 'updatedAt'],
                order: { createdAt: 'ASC', id: 'ASC' }
            }),
            this.db.getRepository(XpertAgentExecution).find({
                where: {
                    tenantId: conversation.tenantId,
                    organizationId: conversation.organizationId ?? IsNull(),
                    threadId
                },
                select: ['id', 'parentId', 'updatedAt', 'status'],
                order: { id: 'ASC' }
            })
        ])
        const roots = new Map<string, string[]>()
        const children = new Map<string, typeof executions>()
        const restricted = usesRuntimePresentation()
        for (const row of executions) {
            if (!row.parentId) roots.set(row.id, [])
            else {
                const bucket = children.get(row.parentId) ?? []
                bucket.push(row)
                children.set(row.parentId, bucket)
            }
        }
        for (const message of messages) {
            if (message.createdInThreadId && message.createdInThreadId !== threadId) continue
            roots.get(message.executionId)?.push(message.id + ':' + message.updatedAt.toISOString())
        }
        const revisions = new Map<string, string>()
        const dirty: string[] = []
        for (const root of executions) {
            const visible = roots.get(root.id)
            if (!visible?.length || !children.has(root.id)) continue
            const tree = [root]
            const visited = new Set<string>()
            for (const run of tree) {
                if (visited.has(run.id)) continue
                visited.add(run.id)
                for (const child of children.get(run.id) ?? []) tree.push(child)
            }
            const revision = JSON.stringify([threadId, conversation.id, restricted, visible, tree])
            revisions.set(root.id, revision)
            if (
                cache.get(root.id)?.revision !== revision ||
                ['running', 'pending', 'interrupted'].includes(root.status)
            )
                dirty.push(root.id)
        }
        if (dirty.length) {
            const selected = [...(await this.entries(context, dirty, false)).values()]
            const previews = await this.previews(context, selected)
            const next = new Map<string, TChatAgentRunSummary[]>()
            for (const id of dirty) next.set(id, [])
            selected.forEach(({ root }, i) => next.get(root).push(previews[i]))
            for (const [id, items] of next) cache.set(id, { revision: revisions.get(id), items })
        }
        for (const key of cache.keys()) if (!revisions.has(key)) cache.delete(key)
        return this.workers(
            context,
            [...revisions.keys()].flatMap((id) => cache.get(id).items)
        )
    }

    async list(context: Context, query: ListQuery) {
        const entries = [...(await this.entries(context, undefined, false)).values()].filter(
            (e) => !query.invocationKind || e.run.invocationKind === query.invocationKind
        )
        const selected = entries.slice(query.after, query.after + query.limit)
        const items = await this.workers(context, await this.previews(context, selected))
        const nextCursor = query.after + items.length
        return { items, nextCursor, hasMore: nextCursor < entries.length }
    }

    async read(context: Context, id: string, query: TranscriptQuery) {
        // Scope before expanding. A guessed ID is never passed to a database UUID column.
        const { tenantId, organizationId } = context.conversation
        const edges = await this.db.getRepository(XpertAgentExecution).find({
            where: { tenantId, organizationId: organizationId ?? IsNull(), threadId: context.threadId },
            select: ['id', 'parentId']
        })
        const parents = new Map(edges.map((row) => [row.id, row.parentId]))
        let ancestor = parents.get(id)
        const seen = new Set([id])
        while (ancestor && parents.get(ancestor) && !seen.has(ancestor)) {
            seen.add(ancestor)
            ancestor = parents.get(ancestor)
        }
        if (!ancestor || seen.has(ancestor) || !parents.has(ancestor)) throw new NotFoundException()
        const entry = (await this.entries(context, [ancestor])).get(id)
        if (!entry) throw new NotFoundException()
        const { run, root, runs } = entry
        const asyncWorker = run.worker?.returnMode === 'async'
        if (asyncWorker && run.anchorMessageId) return this.background(context, run, query)
        const messages = (await this.sources(context, [entry])).get(root) ?? []
        const located = { ...run, ...agentNavigation(runs, messages, root).get(id) }
        if (asyncWorker) return this.background(context, located, query)
        const items = [...inputItem(run), ...transcriptItems(messages, runs, id)]
        return { run: summary(located, items), ...transcriptPage(items, query) }
    }
}
