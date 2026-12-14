// The selected channel is the model's history, not the root transcript. Never copy the state object.
import {
    AIMessage,
    BaseMessage,
    HumanMessage,
    isAIMessage,
    isBaseMessage,
    isHumanMessage,
    isToolMessage,
    ToolMessage
} from '@langchain/core/messages'
import { channelName, type IXpertAgent, type TMessageChannel } from '@xpert-ai/contracts'
import { get } from 'lodash'
import { z } from 'zod/v3'
import { toolMode } from './worker-tools'

export const contextMode = z.enum(['fork', 'task'])
export const returnMode = z.enum(['sync', 'async'])
export const settingsSchema = z.object({
    context: contextMode.default('fork'),
    returnMode: returnMode.default('sync'),
    lockContext: z.boolean().default(false),
    lockReturnMode: z.boolean().default(false),
    toolMode: toolMode.default('inherit'),
    allowedTools: z.string().nullish(),
    isolatedFollowers: z.string().nullish()
})
export type Settings = z.output<typeof settingsSchema>
export type Task = {
    input: string
    title?: string
    context: 'fork' | 'task'
    returnMode: 'sync' | 'async'
    toolNames?: string[]
}

export function resolveTask(settings: Settings, input: Pick<Task, 'input'> & Partial<Task>): Task {
    const conflicts: string[] = []
    if (settings.lockContext && input.context && input.context !== settings.context)
        conflicts.push(`context=${settings.context} (requested ${input.context})`)
    if (settings.lockReturnMode && input.returnMode && input.returnMode !== settings.returnMode)
        conflicts.push(`returnMode=${settings.returnMode} (requested ${input.returnMode})`)
    if (conflicts.length)
        throw new Error(
            `No sub-agent started. The Assistant has fixed ${conflicts.join(', ')}. ` +
                'Report the conflict to the user. Do not retry by changing or omitting the requested modes.'
        )
    return {
        input: input.input,
        title: input.title,
        context: input.context ?? settings.context,
        returnMode: input.returnMode ?? settings.returnMode
    }
}

export function modelHistory(state: object, channel: TMessageChannel | undefined, variable?: string): BaseMessage[] {
    return (variable ? get(state, variable) : channel?.messages) ?? []
}

const call = z.object({ id: z.string().min(1), name: z.string().min(1), args: z.record(z.unknown()) })
const text = z.string()
const item = z.object({ id: z.string().optional(), content: text })
const row = z.discriminatedUnion('role', [
    item.extend({ role: z.literal('human') }),
    item.extend({ role: z.literal('ai'), calls: z.array(call) }),
    item.extend({
        role: z.literal('tool'),
        callId: z.string(),
        name: z.string().optional(),
        status: z.enum(['success', 'error']).optional()
    })
])
export const seedSchema = z.object({
    history: z.array(row),
    summary: z.string().optional(),
    sys: z.object({
        language: z.string().nullish(),
        timezone: z.string().nullish(),
        user_email: z.string().nullish(),
        date: z.string().nullish(),
        datetime: z.string().nullish(),
        common_times: z.string().nullish(),
        project_instruction: z.string().nullish()
    })
})
export type Seed = z.output<typeof seedSchema>
function unsafeHistory(): never {
    throw new Error('Cannot verify the parent tool-call boundary. Use task mode with explicit instructions.')
}
// Historical tool calls are model context, not reusable credentials. Drop conventional secret parameters at every depth.
function historicalArgs(args: object) {
    return JSON.parse(
        JSON.stringify(args, (key, value) =>
            /^(authorization|cookie|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|credentials)$/i.test(
                key
            )
                ? undefined
                : value
        )
    )
}
function textContent(message: BaseMessage) {
    if (typeof message.content === 'string') return message.content
    return message.content
        .flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : []))
        .join('\n')
}

export function captureSeed(
    state: Record<string, unknown>,
    agent: IXpertAgent,
    callId: string,
    mode: Task['context']
): Seed {
    const seed = seedSchema.parse({ sys: state.sys, history: [] })
    if (mode === 'task') return seed
    const channel = state[channelName(agent.key)] as TMessageChannel | undefined
    const current = channel?.messages
    if (!Array.isArray(current)) unsafeHistory()
    let boundary = current.length - 1
    while (boundary >= 0 && isToolMessage(current[boundary])) boundary--
    const origin = current[boundary]
    if (!origin || !isAIMessage(origin) || origin.tool_calls?.filter((c) => c.id === callId).length !== 1)
        unsafeHistory()
    const variable = agent.options?.historyVariable
    const history = modelHistory(state, channel, variable)
    if (!Array.isArray(history) || !history.every(isBaseMessage)) unsafeHistory()
    const positions = history.flatMap((msg, i) =>
        isAIMessage(msg) && msg.tool_calls?.some((c) => c.id === callId) ? [i] : []
    )
    if (positions.length !== 1 || history.slice(positions[0] + 1).some((m) => !isToolMessage(m))) unsafeHistory()
    if (typeof channel.summary === 'string' && channel.summary) seed.summary = channel.summary
    const pending = new Set<string>()
    const seen = new Set<string>()
    for (const message of history.slice(0, positions[0])) {
        if (!isToolMessage(message) && pending.size) unsafeHistory()
        const content = textContent(message)
        const id = message.id
        if (isAIMessage(message)) {
            const calls = (message.tool_calls ?? []).map((c) =>
                call.parse({ id: c.id, name: c.name, args: historicalArgs(c.args) })
            )
            for (const c of calls) {
                if (seen.has(c.id) || c.id === callId) unsafeHistory()
                pending.add(c.id)
                seen.add(c.id)
            }
            seed.history.push({ role: 'ai', content, id, calls })
        } else if (isToolMessage(message)) {
            if (!pending.delete(message.tool_call_id)) unsafeHistory()
            seed.history.push({
                role: 'tool',
                content,
                id,
                callId: message.tool_call_id,
                name: message.name,
                status: message.status
            })
        } else if (isHumanMessage(message)) seed.history.push({ role: 'human', content, id })
    }
    if (pending.size) unsafeHistory()
    return seed
}

export function initialState(
    seed: Seed,
    task: Task,
    key: string,
    id: string,
    planMode: boolean,
    paths: { workspace_path?: string; workspace_root?: string; memory_workspace_path?: string } = {}
) {
    const restore = () =>
        seed.history.map((entry) => {
            const fields = { id: entry.id, content: entry.content }
            if (entry.role === 'human') return new HumanMessage(fields)
            if (entry.role === 'tool')
                return new ToolMessage({
                    ...fields,
                    tool_call_id: entry.callId,
                    name: entry.name,
                    status: entry.status
                })
            return new AIMessage({
                ...fields,
                tool_calls: entry.calls.map(({ id, name, args }) => ({ id, name, args: structuredClone(args) }))
            })
        })
    return {
        messages: restore(),
        [channelName(key)]: { messages: restore(), summary: seed.summary },
        inputIdentity: { id },
        human: { input: task.input, planMode },
        input: task.input,
        sys: {
            language: '',
            user_email: '',
            timezone: '',
            date: '',
            datetime: '',
            common_times: '',
            ...structuredClone(seed.sys),
            ...paths
        }
    }
}

export function finalResult(messages: BaseMessage[], id: string, key: string): string {
    const receipt = messages.findIndex((m) => isHumanMessage(m) && m.id === `input:${id}:${key}:0`)
    const last = messages.at(-1)
    if (
        receipt < 0 ||
        !last ||
        !isAIMessage(last) ||
        last.tool_calls?.length ||
        last.invalid_tool_calls?.length ||
        !textContent(last).trim()
    )
        throw new Error('Worker produced no final answer for this task.')
    return textContent(last)
}
