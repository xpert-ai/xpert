import { BaseCallbackHandler } from '@langchain/core/callbacks/base'
import { isGraphInterrupt } from '@langchain/langgraph'
import { randomUUID } from 'node:crypto'
import type { Facts, TraceEvent } from './trace.schema'

// Fixed numeric channels and bounded counts only. Never serialize inputs, message bodies,
// hidden reasoning, model configuration, tool results, exception text or checkpoint payloads.
const counters = new Set([
    'count',
    'total',
    'step',
    'index',
    'offset',
    'limit',
    'page',
    'size',
    'length',
    'score',
    'progress',
    'remaining',
    'quantity',
    'available',
    'forecast',
    'reorder_qty',
    'success',
    'done',
    'retry',
    'attempt',
    'timeout',
    'timeout_ms',
    'input_tokens',
    'output_tokens',
    'total_tokens'
])
const collections = new Set(['messages', 'tools', 'tasks', 'items', 'results', 'files', 'documents', 'tool_calls'])
export function traceFacts(value: unknown): Facts | undefined {
    try {
        return summarize(value)
    } catch {
        return undefined
    }
}
function summarize(value: unknown): Facts | undefined {
    const facts: Facts = {}
    if (typeof value === 'string') facts.characters = value.length
    else if (Array.isArray(value)) facts.count = value.length
    else if (value && typeof value === 'object') {
        for (const name of counters) {
            const v = Object.getOwnPropertyDescriptor(value, name)?.value
            if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) facts[name] = v
        }
        for (const name of collections) {
            const v = Object.getOwnPropertyDescriptor(value, name)?.value
            if (Array.isArray(v)) facts[name + '.length'] = v.length
        }
    }
    return Object.keys(facts).length ? facts : undefined
}

function identifier(value: unknown) {
    return typeof value === 'string' &&
        /^[\p{L}\p{N}_.:\-/|]{1,160}$/u.test(value) &&
        !/(?:^sk-|^eyJ|bearer|secret|password|api[_-]?key)/i.test(value)
        ? value
        : undefined
}
function usage(value: unknown): number | undefined {
    if (!value || typeof value !== 'object') return
    if ('total_tokens' in value && typeof value.total_tokens === 'number') return value.total_tokens
    if ('totalTokens' in value && typeof value.totalTokens === 'number') return value.totalTokens
}
function toolFacts(input: string) {
    if (input.length < 8192)
        try {
            return traceFacts(JSON.parse(input)) ?? traceFacts(input)
        } catch {
            /* unstructured */
        }
    return traceFacts(input)
}

export function observeExecution(executionId: string, write: (event: TraceEvent) => void, signal?: AbortSignal) {
    const segment = randomUUID()
    const active = new Map<string, TraceEvent>()
    const parents = new Map<string, string | undefined>()
    const first = new Set<string>()
    let root: string | undefined
    const publish = (event: TraceEvent) => {
        try {
            write(event)
        } catch {
            /* Observation must never affect the business stream. */
        }
    }
    function start(
        kind: TraceEvent['kind'],
        id: string,
        parent: string | undefined,
        name: unknown,
        metadata?: Record<string, unknown>,
        facts?: Facts
    ) {
        if (parents.size >= 20000 || parents.has(id)) return
        parents.set(id, parent)
        if (kind === 'node') {
            if (!parent && !root) {
                root = id
                kind = 'graph'
            } else if (!metadata?.langgraph_node || metadata.langgraph_node !== name) return
        }
        let owner = parent
        for (let n = 0; owner && !active.has(owner) && n < 100; n++) owner = parents.get(owner)
        const event: TraceEvent = {
            at: Date.now(),
            id,
            parent: owner,
            executionId: identifier(metadata?.executionId) ?? executionId,
            segment,
            name: identifier(name) ?? kind,
            kind,
            phase: 'start',
            facts,
            step: typeof metadata?.langgraph_step === 'number' ? metadata.langgraph_step : undefined,
            namespace: identifier(metadata?.langgraph_checkpoint_ns),
            triggers: Array.isArray(metadata?.langgraph_triggers)
                ? metadata.langgraph_triggers.slice(0, 6).flatMap((t) => identifier(t) ?? [])
                : undefined
        }
        active.set(id, event)
        publish(event)
    }
    function end(id: string, phase: TraceEvent['phase'], facts?: Facts, error?: string, tokens?: number) {
        const event = active.get(id)
        if (!event) return
        active.delete(id)
        publish({ ...event, at: Date.now(), phase, facts, error, tokens })
    }
    function fail(e: Error, id: string) {
        if (isGraphInterrupt(e)) end(id, 'waiting')
        else if (signal?.aborted || e.name === 'AbortError') end(id, 'cancelled')
        else
            end(
                id,
                'error',
                undefined,
                ['TypeError', 'RangeError', 'TimeoutError', 'SyntaxError'].includes(e.name) ? e.name : 'Error'
            )
    }
    const callback = BaseCallbackHandler.fromMethods({
        handleChainStart(_c, inputs, id, parent, _tags, metadata, _type, name) {
            start('node', id, parent, name, metadata, traceFacts(inputs))
        },
        handleChainEnd(output, id) {
            end(id, 'success', traceFacts(output))
        },
        handleChainError: fail,
        handleToolStart(tool, input, id, parent, _tags, metadata, name) {
            start('tool', id, parent, name ?? tool.id.at(-1), metadata, toolFacts(input))
        },
        handleToolEnd(output, id) {
            const failed = output && typeof output === 'object' && 'status' in output && output.status === 'error'
            end(id, failed ? 'error' : 'success', traceFacts(output), failed ? 'ToolError' : undefined)
        },
        handleToolError: fail,
        handleLLMStart(llm, prompts, id, parent, _extra, _tags, metadata, name) {
            start('model', id, parent, name ?? llm.id.at(-1), metadata, { prompts: prompts.length })
        },
        handleChatModelStart(llm, groups, id, parent, _extra, _tags, metadata, name) {
            start('model', id, parent, name ?? llm.id.at(-1), metadata, {
                messages: groups.reduce((n, g) => n + g.length, 0)
            })
        },
        handleLLMNewToken(token, _i, id) {
            const run = active.get(id)
            if (!token || !run || first.has(id)) return
            first.add(id)
            publish({ ...run, phase: 'first', at: Date.now(), facts: undefined })
        },
        handleLLMEnd(result, id) {
            const gen = result.generations?.[0]?.[0]
            const msg = gen && 'message' in gen ? gen.message : undefined
            const tokens =
                usage(result.llmOutput?.tokenUsage) ??
                usage(msg && typeof msg === 'object' && 'usage_metadata' in msg ? msg.usage_metadata : null)
            end(id, 'success', traceFacts(gen?.text), undefined, tokens)
        },
        handleLLMError: fail
    })
    return {
        callback,
        checkpoint(values: unknown, waiting: boolean) {
            publish({
                id: randomUUID(),
                executionId,
                segment,
                kind: 'checkpoint',
                at: Date.now(),
                name: 'checkpoint',
                phase: waiting ? 'waiting' : 'success',
                facts: traceFacts(values)
            })
        }
    }
}
