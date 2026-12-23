// Project only emitted events. Business messages may already be ahead of an async delivery boundary.
// Reuse the message reducers, but own all inputs so later mutations cannot change queued events or snapshots.
import {
    appendMessageContent,
    createMessageAppendContextTracker,
    IChatMessage,
    TAvatar,
    isRuntimeAgentExecution,
    TChatAgentRunSummary,
    TChatMessageStep,
    TMessageContentComplex,
    TRunDisplayMessage,
    TRunDisplaySnapshot
} from '@xpert-ai/contracts'
import z from 'zod'
import { callSchema, insertCall, validatedCall } from '../agent-timeline'
import { executionDuration } from '../execution-duration'
import { agentRunIdentity } from '../agent-run-identity'
import {
    appendMessageSteps,
    sanitizeMessageContentForPersistence
} from '../../../chat-message/message-step-persistence'

const agentSchema = z.object({
    id: z.string(),
    metadata: z.unknown().optional(),
    parentId: z.string().optional(),
    agentKey: z.string().optional(),
    xpertId: z.string().optional(),
    xpertName: z.string().optional(),
    avatar: z.custom<TAvatar>().optional(),
    xpert: z.object({ avatar: z.custom<TAvatar>().optional() }).optional(),
    title: z.string().optional(),
    status: z.string().optional(),
    error: z.string().optional(),
    elapsedTime: z.preprocess(executionDuration, z.number().optional()),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional()
})
const agentEventSchema = z.object({
    type: z.literal('event'),
    event: z.enum(['on_agent_start', 'on_agent_end']),
    agentCall: callSchema.extend({ transcriptSeq: z.number().optional() }).optional(),
    data: z.preprocess((value) => (isRuntimeAgentExecution(value) ? undefined : value), agentSchema)
})
const lifecycleSchema = z.object({
    type: z.literal('event'),
    event: z.enum(['on_message_start', 'on_message_end']),
    data: z.object({
        id: z.string(),
        role: z.string().optional(),
        executionId: z.string().optional(),
        conversationId: z.string().nullish(),
        parentId: z.string().nullish(),
        content: z
            .custom<
                IChatMessage['content']
            >((value) => value === undefined || typeof value === 'string' || Array.isArray(value))
            .optional(),
        reasoning: z
            .custom<IChatMessage['reasoning']>((value) => value === undefined || Array.isArray(value))
            .optional(),
        events: z.custom<IChatMessage['events']>((value) => value === undefined || Array.isArray(value)).optional(),
        status: z
            .custom<IChatMessage['status']>((value) => value === undefined || typeof value === 'string')
            .optional(),
        error: z.string().nullish()
    })
})
const deltaSchema = z.object({
    type: z.literal('message'),
    data: z.union([
        z.string(),
        z.custom<TMessageContentComplex>((value) => value !== null && typeof value === 'object')
    ])
})
const stepSchema = z.object({
    type: z.literal('event'),
    event: z.literal('on_tool_message'),
    data: z.custom<TChatMessageStep>((value) => value !== null && typeof value === 'object')
})

export interface FrozenDisplay extends Pick<TRunDisplaySnapshot, 'lastEventAt'> {
    activeMessageId: string
    messages: TRunDisplayMessage[]
    /** Private reducer state for joining the first text delta after the saved cursor. */
    appendContext?: { source?: string; streamId?: string } | null
}

export class DisplaySnapshotCapture {
    private readonly messages = new Map<string, IChatMessage>()
    private readonly agents = new Map<string, Map<string, TChatAgentRunSummary>>()
    private readonly appendContext: ReturnType<typeof createMessageAppendContextTracker>
    private activeMessageId: string | null = null
    private lastEventAt: string | undefined
    private lastCapture = 0
    private dirty = false
    private frozen: FrozenDisplay | null = null

    constructor(
        private readonly interval = 1000,
        initial?: FrozenDisplay
    ) {
        this.appendContext = createMessageAppendContextTracker(initial?.appendContext)
        if (initial) {
            this.activeMessageId = initial.activeMessageId
            for (const message of initial.messages) this.messages.set(message.id, { ...message })
        }
    }

    /** Read the accumulated replies after replay, even when the projection exceeded the snapshot size limit. */
    get replies() {
        return [...this.messages.values()]
    }

    // Recovery feeds the same pure display reducer without serializing snapshots
    // or dispatching any business events, tools or actions.
    apply(event: unknown) {
        let receivedActivity = false
        const lifecycle = lifecycleSchema.safeParse(event)
        if (lifecycle.success) {
            const { data, event: name } = lifecycle.data
            if (name === 'on_message_start' && (!data.role || data.role === 'ai' || data.role === 'assistant')) {
                this.activeMessageId = data.id
                this.appendContext.reset()
                this.messages.set(data.id, {
                    ...JSON.parse(JSON.stringify(data)),
                    role: 'ai',
                    content: cloneContent(data.content ?? '')
                })
                this.dirty = true
                receivedActivity = true
            } else if (name === 'on_message_end') {
                const message = this.messages.get(data.id)
                if (message) {
                    message.status = data.status ?? message.status
                    message.error = data.error
                    this.dirty = true
                    receivedActivity = true
                }
            }
        }
        const message = this.activeMessageId ? this.messages.get(this.activeMessageId) : null
        if (!message) return false
        const delta = deltaSchema.safeParse(event)
        if (delta.success && (typeof delta.data.data !== 'string' || delta.data.data.length > 0)) {
            const incoming = cloneContent(delta.data.data)
            const { messageContext } = this.appendContext.resolve({
                incoming,
                fallbackStreamId: message.id
            })
            // A plain string belongs to the active reply. Preserve that provenance when
            // the reducer turns it into a text part. Structured parts keep their own producer.
            const part =
                typeof incoming === 'string'
                    ? {
                          type: 'text' as const,
                          text: incoming,
                          id: message.id,
                          executionId: message.executionId
                      }
                    : incoming
            appendMessageContent(message, part, messageContext)
            this.dirty = true
            receivedActivity = true
        }
        const step = stepSchema.safeParse(event)
        if (step.success) {
            appendMessageSteps(message, [cloneContent(step.data.data)])
            this.dirty = true
            receivedActivity = true
        }
        const agent = agentEventSchema.safeParse(event)
        if (agent.success) {
            if (agent.data.agentCall)
                insertCall(message, { ...agent.data.agentCall, ...validatedCall(agent.data.agentCall) })
            let runs = this.agents.get(message.id)
            if (!runs) this.agents.set(message.id, (runs = new Map()))
            const { metadata, xpert, ...value } = agent.data.data
            const avatar = value.avatar ?? xpert?.avatar
            runs.set(value.id, {
                ...runs.get(value.id),
                ...value,
                ...(avatar ? { avatar } : {}),
                ...agentRunIdentity(metadata)
            })
            this.dirty = true
            receivedActivity = true
        }
        if (receivedActivity) this.lastEventAt = new Date(Date.now()).toISOString()
        return { message, receivedActivity, lifecycle: lifecycle.success }
    }

    capture(event: unknown): FrozenDisplay | null {
        const updated = this.apply(event)
        if (!updated) return null
        const complete = typeof event === 'object' && event !== null && 'type' in event && event.type === 'complete'
        // Heartbeats and unrelated events do not change the display. Retrying a
        // quiet save reuses the same frozen value, including an oversized null.
        if (!complete && !updated.receivedActivity) return null
        if (!this.dirty) return complete ? this.frozen : null
        // Coalesce tool/agent bursts as well as text. Lifecycle and final flushes
        // remain synchronous boundaries with the exact represented Redis cursor.
        if (!complete && !updated.lifecycle && Date.now() - this.lastCapture < this.interval) return null
        this.lastCapture = Date.now()
        compactDelegatedReasoning(updated.message)
        const result: FrozenDisplay = {
            activeMessageId: updated.message.id,
            appendContext: this.appendContext.current(),
            lastEventAt: this.lastEventAt,
            messages: [...this.messages.values()].map((item) => ({
                id: item.id,
                role: 'ai',
                executionId: item.executionId,
                conversationId: item.conversationId,
                parentId: item.parentId,
                content: item.content,
                reasoning: item.reasoning,
                events: item.events,
                status: item.status,
                error: item.error,
                agentRuns: [...(this.agents.get(item.id)?.values() ?? [])]
            }))
        }
        const serialized = JSON.stringify(result)
        // Keep the previous durable snapshot and bounded tail on overflow; never silently truncate display state.
        this.frozen = Buffer.byteLength(serialized) <= 2 * 1024 * 1024 ? JSON.parse(serialized) : null
        this.dirty = false
        return this.frozen
    }
}

// Parallel children interleave deltas, so the adjacent-chunk reducer alone can
// exhaust the snapshot budget on repeated metadata. AgentTimeline assigns a
// stable first sequence to each part. Leave untagged reasoning in its original order.
function compactDelegatedReasoning(message: IChatMessage) {
    if (!message.reasoning?.length) return
    const streams = new Map<number, (typeof message.reasoning)[number]>()
    message.reasoning = message.reasoning.filter((part) => {
        if (
            !part.id ||
            !part.executionId ||
            !('transcriptFirstSeq' in part) ||
            typeof part.transcriptFirstSeq !== 'number'
        )
            return true
        const previous = streams.get(part.transcriptFirstSeq)
        if (!previous) {
            streams.set(part.transcriptFirstSeq, part)
            return true
        }
        if (previous.id !== part.id || previous.executionId !== part.executionId || previous.runId !== part.runId)
            return true
        previous.text += part.text
        return false
    })
}

function cloneContent<T>(content: T): T {
    return JSON.parse(JSON.stringify(sanitizeMessageContentForPersistence(content)))
}
