// One public projection for committed replies, display snapshots and live events.
// A call grants no access. Only resolved executions in the authorized thread may be opened.
import type {
    IChatMessage,
    TChatAgentRunSummary,
    TMessageContentAgentCall,
    TMessageContentComplex
} from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { callSchema, validatedCall } from '../../shared/stream/agent-timeline'

type Reply = Partial<Pick<IChatMessage, 'id' | 'content' | 'reasoning' | 'executionId' | 'historical'>> & {
    agentRuns?: TChatAgentRunSummary[]
}
const tool = z.object({ category: z.literal('Tool'), status: z.string().optional(), error: z.unknown().optional() })
export function dispatchReceipt(part: unknown) {
    if (!part || typeof part !== 'object' || !('data' in part)) return false
    const result = tool.safeParse(part.data)
    return result.success && !result.data.error && ['running', 'success'].includes(result.data.status)
}

export function callFor(run: TChatAgentRunSummary): TMessageContentAgentCall | null {
    if (run.isRoot || !run.invocationKind || !run.parentId) return null
    return {
        type: 'agent_call',
        id: 'agent-call:' + run.id,
        runId: run.id,
        executionId: run.parentId,
        invocationKind: run.invocationKind,
        sourceToolCallId: run.sourceToolCallId
    }
}

export function ownerIndex(runs: TChatAgentRunSummary[]) {
    const byId = new Map(runs.map((run) => [run.id, run]))
    const owners = new Map<string, string>()
    for (const run of runs) {
        const visited = new Set<string>()
        let current = run
        while (current && !visited.has(current.id)) {
            visited.add(current.id)
            if (callFor(current)) {
                owners.set(run.id, current.id)
                break
            }
            current = byId.get(current.parentId)
        }
    }
    return owners
}

function legacyParts(content: IChatMessage['content']) {
    return Array.isArray(content) ? content.filter((part) => part.type !== 'agent_call') : content
}

export function projectReplies(messages: Reply[], enabled: boolean) {
    if (!enabled) {
        for (const message of messages) message.content = legacyParts(message.content)
        return
    }
    const summaries = new Map<string, TChatAgentRunSummary>()
    for (const message of messages) {
        if (!message.historical)
            for (const run of message.agentRuns ?? []) {
                summaries.set(run.id, { ...summaries.get(run.id), ...run })
            }
    }
    const runs = [...summaries.values()]
    const owners = ownerIndex(runs)
    const byDispatch = new Map<string, TMessageContentAgentCall[]>()
    for (const run of runs) {
        const call = callFor(run)
        if (!call?.sourceToolCallId) continue
        const key = call.executionId + ':' + call.sourceToolCallId
        byDispatch.set(key, [...(byDispatch.get(key) ?? []), call])
    }
    // A legacy run can lack both a marker and a dispatch receipt. Do not strip
    // its only transcript (or its nested runs) when there is no replacement.
    const anchors = new Map<TMessageContentComplex, TMessageContentAgentCall[]>()
    const anchored = new Set<string>()
    for (const message of messages) {
        if (message.historical || !Array.isArray(message.content)) continue
        for (const part of message.content) {
            if (owners.has(part.executionId) || owners.has(part.parentExecutionId)) continue
            let calls: TMessageContentAgentCall[] = []
            if (part.type === 'agent_call') {
                const parsed = callSchema.safeParse(part)
                if (parsed.success) {
                    const summary = summaries.get(parsed.data.runId)
                    if (
                        summary?.parentId === parsed.data.executionId &&
                        summary.invocationKind === parsed.data.invocationKind
                    )
                        calls = [validatedCall(parsed.data)]
                }
            } else if (part.type === 'component' && dispatchReceipt(part)) {
                calls = byDispatch.get((part.executionId ?? message.executionId) + ':' + part.id) ?? []
            }
            if (!calls.length) continue
            anchors.set(part, calls)
            for (const call of calls) anchored.add(call.runId)
        }
    }
    const projected = new Set<string>()
    for (const [id, owner] of owners) {
        let current = owner
        const visited = new Set<string>()
        while (current && !visited.has(current)) {
            if (anchored.has(current)) {
                projected.add(id)
                break
            }
            visited.add(current)
            current = owners.get(summaries.get(current)?.parentId)
        }
    }
    const placed = new Set<string>()
    for (const message of messages) {
        if (message.historical || !projected.size) {
            message.content = legacyParts(message.content)
            continue
        }
        const selected: TChatAgentRunSummary[] = []
        const parts: TMessageContentComplex[] = []
        const insert = (call: TMessageContentAgentCall) => {
            if (placed.has(call.runId) || owners.has(call.executionId)) return
            const summary = summaries.get(call.runId)
            if (!summary || call.executionId !== summary.parentId) return
            placed.add(call.runId)
            parts.push(call)
            const { inputs: _inputs, ...display } = summary
            selected.push({ ...display, transcriptVersion: summary.transcriptVersion ?? 0 })
        }
        const belongs = (part: { executionId?: string; parentExecutionId?: string }) =>
            projected.has(part.executionId) || projected.has(part.parentExecutionId)
        if (Array.isArray(message.content)) {
            for (const part of message.content) {
                if (belongs(part)) continue
                const calls = anchors.get(part)
                if (calls) calls.forEach(insert)
                else if (part.type !== 'agent_call') parts.push(part)
            }
            message.content = parts
        }
        message.reasoning = message.reasoning?.filter((part) => !belongs(part))
        message.agentRuns = [...(message.agentRuns ?? []).filter((run) => !projected.has(run.id)), ...selected]
    }
}

export const transcriptQuery = z
    .object({
        after: z.coerce.number().int().nonnegative().safe().default(0),
        limit: z.coerce.number().int().positive().max(100).default(100)
    })
    .strict()
export const backgroundQuery = transcriptQuery.extend({
    background: z.literal('true'),
    targetConversationId: z.string().uuid().optional(),
    targetThreadId: z.string().min(1).max(160).optional()
})
export type BackgroundQuery = z.output<typeof backgroundQuery>
export const readQuery = z.union([transcriptQuery, backgroundQuery])
export const listQuery = transcriptQuery.extend({
    invocationKind: z.enum(['sub_agent', 'external_assistant']).optional()
})
export type TranscriptQuery = z.output<typeof transcriptQuery>
export type ListQuery = z.output<typeof listQuery>
export type TranscriptItem = {
    id: string
    firstSeq: number
    seq: number
    role: 'assistant' | 'user'
    content: TMessageContentComplex[]
}

const visibleTool = z.object({
    category: z.literal('Tool'),
    title: z.string().optional(),
    tool: z.string().optional(),
    status: z.string().optional()
})

export function activityPreview(part: TMessageContentComplex, createdAt: string): TChatAgentRunSummary['lastActivity'] {
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim())
        return { type: 'message', preview: part.text.trim().slice(0, 240), createdAt }
    if (part.type !== 'component') return
    const result = visibleTool.safeParse(part.data)
    if (!result.success) return
    const preview = result.data.title || result.data.tool
    return preview ? { type: 'tool', preview: preview.slice(0, 240), createdAt } : undefined
}

/** Resolve only this execution's items. Direct nested delegations stay as calls. */
export function transcriptItems(messages: Reply[], runs: TChatAgentRunSummary[], runId: string) {
    return transcriptGroups(messages, runs, runId).get(runId) ?? []
}

// Group each root in a single pass even when it contains many parallel calls.
export function transcriptGroups(messages: Reply[], runs: TChatAgentRunSummary[], selectedId?: string) {
    const owners = ownerIndex(runs)
    const groups = new Map<string, TranscriptItem[]>()
    const children = new Map<string, TChatAgentRunSummary[]>()
    for (const run of runs) {
        const parent = owners.get(run.parentId)
        if (!parent || !callFor(run)) continue
        const bucket = children.get(parent) ?? []
        bucket.push(run)
        children.set(parent, bucket)
    }
    let legacy = 1
    for (const message of messages) {
        if (!Array.isArray(message.content)) continue
        for (const part of message.content) {
            const owner = owners.get(part.executionId) ?? owners.get(part.parentExecutionId)
            if (!owner || (selectedId && owner !== selectedId) || part.type === 'reasoning') continue
            const runId = owner
            const nested = children.get(owner) ?? []
            const items = groups.get(owner) ?? []
            groups.set(owner, items)
            if (
                part.type === 'component' &&
                dispatchReceipt(part) &&
                nested.some((r) => r.sourceToolCallId && r.sourceToolCallId === part.id)
            )
                continue
            if (part.type === 'agent_call' && !nested.some((r) => r.id === part.runId)) continue
            const seq =
                'transcriptSeq' in part && typeof part.transcriptSeq === 'number' ? part.transcriptSeq : ++legacy
            const firstSeq =
                'transcriptFirstSeq' in part && typeof part.transcriptFirstSeq === 'number'
                    ? part.transcriptFirstSeq
                    : seq
            items.push({
                id: message.id + ':' + firstSeq,
                seq,
                firstSeq,
                role: 'assistant',
                content: [{ ...part, executionId: runId, parentExecutionId: undefined }]
            })
        }
    }
    for (const items of groups.values()) items.sort((a, b) => a.seq - b.seq)
    return groups
}

export function transcriptPage(items: TranscriptItem[], { after, limit }: TranscriptQuery) {
    const changes = items.filter((item) => item.seq > after)
    const page = changes.slice(0, limit)
    return { items: page, nextCursor: page.at(-1)?.seq ?? after, hasMore: changes.length > limit }
}
