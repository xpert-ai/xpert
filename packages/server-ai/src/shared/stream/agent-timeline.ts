// Capture the call before the next delta, even when dispatch has no Tool component.
// Ownership travels on each event so a Redis resume does not depend on replaying the start.
import { IChatMessage, isRuntimeAgentExecution, TMessageContentAgentCall } from '@xpert-ai/contracts'
import { agentRunIdentity } from './agent-run-identity'
import { z } from 'zod/v3'

export const callSchema = z.object({
    type: z.literal('agent_call'),
    id: z.string().min(1),
    executionId: z.string().min(1),
    runId: z.string().min(1),
    sourceToolCallId: z.string().optional(),
    invocationKind: z.enum(['sub_agent', 'external_assistant'])
})
export function validatedCall(part: z.output<typeof callSchema>): TMessageContentAgentCall {
    return {
        type: 'agent_call',
        id: part.id,
        executionId: part.executionId,
        runId: part.runId,
        invocationKind: part.invocationKind,
        sourceToolCallId: part.sourceToolCallId
    }
}
const lifecycle = z.object({ id: z.string(), parentId: z.string().nullish(), metadata: z.unknown() })

export function insertCall(message: Pick<IChatMessage, 'content'>, call: TMessageContentAgentCall) {
    const parts = Array.isArray(message.content)
        ? [...message.content]
        : message.content
          ? [{ type: 'text' as const, text: message.content }]
          : []
    if (parts.some((part) => part.type === 'agent_call' && part.runId === call.runId)) return
    parts.push(call)
    message.content = parts
}

export class AgentTimeline {
    private readonly owners = new Map<string, string>()
    private readonly dispatch = new Set<string>()
    private readonly seen = new Set<string>()
    private readonly first = new Map<string, number>()
    private readonly boundaries = new Map<string, number>()
    private seq = 0

    bind<T extends { data: unknown }>(event: T, message: Pick<IChatMessage, 'content'>): T {
        const payload = event.data
        if (!payload || typeof payload !== 'object' || !('data' in payload) || !('type' in payload)) return event
        const part = payload.data
        if (!part || typeof part !== 'object') return event
        if (payload.type === 'event' && 'event' in payload && payload.event === 'on_agent_start') {
            const parsed = lifecycle.safeParse(part)
            if (!parsed.success || !parsed.data.parentId || isRuntimeAgentExecution(part)) return event
            const { id, parentId, metadata } = parsed.data
            const identity = agentRunIdentity(metadata)
            const parentOwner = this.owners.get(parentId)
            if (!identity) {
                if (parentOwner) this.owners.set(id, parentOwner)
                return parentOwner ? { ...event, data: { ...payload, transcriptOwner: parentOwner } } : event
            }
            this.owners.set(id, id)
            if (this.seen.has(id)) return event
            this.seen.add(id)
            const { invocationKind, sourceToolCallId } = identity
            if (sourceToolCallId) this.dispatch.add(parentId + ':' + sourceToolCallId)
            const call = {
                type: 'agent_call' as const,
                id: 'agent-call:' + id,
                executionId: parentId,
                runId: id,
                invocationKind,
                sourceToolCallId,
                transcriptSeq: this.tick()
            }
            this.boundaries.set(parentId, call.transcriptSeq)
            insertCall(message, call)
            return { ...event, data: { ...payload, agentCall: call, transcriptOwner: parentOwner } }
        }

        const execution = 'executionId' in part && typeof part.executionId === 'string' ? part.executionId : undefined
        const owner =
            (execution && this.owners.get(execution)) ||
            ('parentExecutionId' in part &&
                typeof part.parentExecutionId === 'string' &&
                this.owners.get(part.parentExecutionId))
        const key = 'id' in part && typeof part.id === 'string' ? part.id : undefined
        if (payload.type === 'event' && 'event' in payload && payload.event === 'on_agent_end' && key) {
            const parent = 'parentId' in part && typeof part.parentId === 'string' && this.owners.get(part.parentId)
            if (parent) return { ...event, data: { ...payload, transcriptOwner: parent } }
        }
        if (payload.type !== 'message' || !('type' in part))
            return owner ? { ...event, data: { ...payload, transcriptOwner: owner } } : event
        if (execution && key && part.type === 'component' && this.dispatch.has(execution + ':' + key))
            return { ...event, data: { ...payload, agentDispatch: true, transcriptOwner: owner } }
        if (!owner) return event
        const seq = this.tick()
        const itemKey =
            key && JSON.stringify([execution, part.type, key, part.type === 'text' && this.boundaries.get(execution)])
        const first = itemKey ? (this.first.get(itemKey) ?? seq) : seq
        if (itemKey) this.first.set(itemKey, first)
        const data = { ...part, transcriptSeq: seq, transcriptFirstSeq: first }
        return { ...event, data: { ...payload, data, transcriptOwner: owner } }
    }

    private tick() {
        return (this.seq = Math.max(this.seq + 1, Date.now() * 1000))
    }
}
