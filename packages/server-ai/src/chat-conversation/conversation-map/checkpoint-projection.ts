// Inspect inert JSON only. Never revive LangChain constructors or forward provider kwargs,
// reasoning blocks, runtime configuration, private channels or credentials to a remote view.
import { z } from 'zod'
import { redactCredentials } from '../../shared/redact-credentials'
import type { DebugMessage } from './checkpoint.schema'

// JsonPlus encodes optional undefined strings as tagged objects in older checkpoints.
const optionalString = z.string().nullish().catch(null)
const messageFields = z.object({
    id: optionalString,
    name: optionalString,
    content: z.unknown(),
    tool_call_id: optionalString,
    tool_calls: z
        .array(z.object({ id: optionalString, name: z.string(), args: z.unknown() }))
        .nullish()
        .catch(null),
    usage_metadata: z
        .object({
            input_tokens: z.number().optional(),
            output_tokens: z.number().optional(),
            total_tokens: z.number().optional()
        })
        .nullish()
        .catch(null)
})
const serialized = z.object({
    lc: z.literal(1),
    type: z.literal('constructor'),
    id: z.tuple([z.enum(['langchain', 'langchain_core']), z.literal('messages'), z.string()]),
    kwargs: messageFields
})
const stored = z.object({ type: z.string(), data: messageFields })
const plain = messageFields.extend({ role: z.string() })
const roles = new Map<string, DebugMessage['role']>([
    ['AIMessage', 'ai'],
    ['ai', 'ai'],
    ['assistant', 'ai'],
    ['HumanMessage', 'human'],
    ['human', 'human'],
    ['user', 'human'],
    ['ToolMessage', 'tool'],
    ['tool', 'tool'],
    ['function', 'tool'],
    ['FunctionMessage', 'tool'],
    ['SystemMessage', 'system'],
    ['system', 'system']
])
const textBlock = z.object({ type: z.enum(['text', 'output_text', 'input_text']), text: z.string() })
const sensitive =
    /^(?:__|env$|configurable$|headers$|lc_kwargs$|additional_kwargs$|response_metadata$|private$)|password|passwd|secret|credential|authorization|cookie|api[_-]?key|private[_-]?key|token$|token[_-]?value|accessToken|refreshToken|connection[_-]?string|passphrase|auth[_-]?header|reasoning|thinking|chain_of_thought/i
const hidden = '[redacted]'
const maxEntries = 5000
const limit = 220000

export function projectCheckpoint(input: unknown) {
    const { channel_values: state } = z.object({ channel_values: z.record(z.unknown()) }).parse(input)
    let remaining = limit,
        entries = maxEntries,
        truncated = false
    const clipped = () => {
        truncated = true
        return '…'
    }
    function text(value: string) {
        const redacted = redactCredentials(value)
            .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, hidden)
            .replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, hidden)
            .replace(
                /((?:secret|api[_-]?key|access[_-]?token|refresh[_-]?token|password|authorization|cookie)["'\s:=]+)[^"'\s,}]+/gi,
                '$1[REDACTED]'
            )
        const size = Math.min(32768, Math.max(0, remaining))
        remaining -= Math.min(size, redacted.length)
        return redacted.length > size ? redacted.slice(0, size) + clipped() : redacted
    }
    function message(item: unknown, depth: number): DebugMessage {
        const constructor = serialized.safeParse(item).data
        const record = !constructor ? stored.safeParse(item).data : undefined
        const flat = !constructor && !record ? plain.safeParse(item).data : undefined
        const kind = constructor?.id[2].replace(/Chunk$/, '') ?? record?.type ?? flat?.role ?? ''
        const role = roles.get(kind)
        const data = constructor?.kwargs ?? record?.data ?? flat
        if (!role || !data) return { role: 'other', content: '[unsupported]' }
        const content = data.content
        const visible =
            typeof content === 'string'
                ? content
                : Array.isArray(content)
                  ? content
                        .flatMap((block) =>
                            typeof block === 'string' ? [block] : (textBlock.safeParse(block).data?.text ?? [])
                        )
                        .join('\n')
                  : ''
        if ((data.tool_calls?.length ?? 0) > 64) truncated = true
        return {
            role,
            content: text(visible),
            ...(data.id && { id: text(data.id) }),
            ...(data.name && { name: text(data.name) }),
            ...(data.tool_call_id && { tool_call_id: text(data.tool_call_id) }),
            ...(data.tool_calls?.length && {
                tool_calls: data.tool_calls.slice(0, 64).map((call) => ({
                    name: text(call.name),
                    ...(call.id && { id: text(call.id) }),
                    args: visit(call.args, depth + 1)
                }))
            }),
            ...(data.usage_metadata && { usage_metadata: data.usage_metadata })
        }
    }
    function fields(source: object, depth: number) {
        const result: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(source)) {
            if (key.startsWith('__') || key === 'constructor' || key === 'prototype') continue
            if (key.length > 256 || remaining <= 0 || entries <= 0) {
                truncated = true
                break
            }
            remaining -= key.length
            result[key] = sensitive.test(key) ? hidden : visit(value, depth + 1, key)
        }
        return result
    }
    function visit(value: unknown, depth: number, key?: string): unknown {
        if (--entries < 0 || remaining <= 0 || depth > 15) return clipped()
        if (typeof value === 'string') return text(value)
        if (Array.isArray(value)) {
            const result: unknown[] = []
            const messages = key === 'messages'
            const items = messages ? value.slice(-300) : value.slice(0, 300)
            if (items.length < value.length) truncated = true
            for (const item of items) {
                if (entries <= 0 || remaining <= 0) {
                    truncated = true
                    break
                }
                if (messages) {
                    entries--
                    result.push(message(item, depth))
                } else result.push(visit(item, depth + 1))
            }
            return result
        }
        if (value && typeof value === 'object') {
            if ('lc' in value && 'type' in value && value.type === 'constructor') return message(value, depth)
            if (
                'type' in value &&
                typeof value.type === 'string' &&
                /^(reasoning|thinking|redacted_thinking|reasoning_content)$/.test(value.type)
            )
                return hidden
            return fields(value, depth)
        }
        return value
    }
    // Make room for the global message history before large channel copies.
    const values = fields(Array.isArray(state.messages) ? { messages: state.messages, ...state } : state, 0)
    return { values, truncated }
}
