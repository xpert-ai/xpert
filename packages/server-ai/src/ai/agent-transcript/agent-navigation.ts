// Navigation can only reference delegates and messages in the authorized root.
// Internal graph nodes are not destinations. Never link a broken/cyclic chain.
import type { IChatMessage, TChatAgentRunSummary } from '@xpert-ai/contracts'
import { callSchema } from '../../shared/stream/agent-timeline'
import { dispatchReceipt } from './agent-transcript'

type Location = Pick<TChatAgentRunSummary, 'anchorMessageId' | 'parentRunId' | 'rootRunId'>

export function agentNavigation(
    runs: TChatAgentRunSummary[],
    messages: { id: string; content?: IChatMessage['content'] }[],
    root: string
) {
    const byId = new Map(runs.map((run) => [run.id, run]))
    const anchors = new Map<string, string>()
    const dispatches = new Map<string, string>()
    for (const run of runs) {
        if (run.sourceToolCallId && run.parentId) dispatches.set(run.parentId + ':' + run.sourceToolCallId, run.id)
    }
    for (const message of messages) {
        if (!message.id || !Array.isArray(message.content)) continue
        for (const part of message.content) {
            if (part.type === 'agent_call') {
                const parsed = callSchema.safeParse(part)
                if (!parsed.success) continue
                const call = parsed.data
                const run = byId.get(call.runId)
                if (
                    run &&
                    run.parentId === call.executionId &&
                    run.invocationKind === call.invocationKind &&
                    !anchors.has(run.id)
                )
                    anchors.set(run.id, message.id)
            } else if (part.type === 'component' && dispatchReceipt(part)) {
                const id = dispatches.get((part.executionId ?? root) + ':' + part.id)
                if (id && !anchors.has(id)) anchors.set(id, message.id)
            }
        }
    }
    const links = new Map<string, Location>()
    for (const run of runs) {
        if (!run.invocationKind || run.isRoot) continue
        const seen = new Set<string>()
        let parentRunId: string | undefined
        let top = run
        let current = run
        while (current && current.id !== root && !seen.has(current.id)) {
            seen.add(current.id)
            if (current.invocationKind) {
                if (current !== run) parentRunId ??= current.id
                top = current
            }
            if (current.parentId === root) {
                const anchorMessageId = anchors.get(top.id) ?? (messages.length === 1 ? messages[0].id : undefined)
                links.set(run.id, {
                    ...(parentRunId ? { parentRunId } : {}),
                    rootRunId: top.id,
                    ...(anchorMessageId ? { anchorMessageId } : {})
                })
                break
            }
            current = byId.get(current.parentId)
        }
    }
    return links
}
