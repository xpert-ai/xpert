import { BaseMessage, isAIMessage, isToolMessage, ToolMessage } from '@langchain/core/messages'
import { ToolCall } from '@langchain/core/messages/tool'
import { Send } from '@langchain/langgraph'
import type { RunnableConfig } from '@langchain/core/runnables'
import { createAgentToolInput, writeAgentToolSnapshot } from './agent-tool-input'

/** Unknown model tool names must reach a tool error node, never arbitrary graph nodes. */
export function routeAgentToolCalls(
    toolCalls: ToolCall[],
    state: object,
    toolNames: ReadonlySet<string>,
    unknownToolNode: string,
    config: RunnableConfig,
    toolAliases?: ReadonlyMap<string, string>
): Send[] {
    if (!toolCalls.length) return []
    const snapshotId = writeAgentToolSnapshot(state, config)
    return toolCalls.map((toolCall) => {
        const resolved = toolNames.has(toolCall.name) ? toolCall.name : toolAliases?.get(toolCall.name)
        const destination = resolved && toolNames.has(resolved) ? resolved : unknownToolNode
        return new Send(destination, createAgentToolInput(toolCall, snapshotId))
    })
}

/**
 * Build the declared destinations for the agent decision branch.
 *
 * LangGraph validates every `Send` target against this list. Middleware tools
 * are added to the graph dynamically, so their node names must be declared
 * alongside the ordinary workflow/model destinations.
 */
export function buildAgentDecisionPathMap(
    baseDecisionPathMap: string[],
    modelLoopEntryNode: string,
    toolNames: string[]
): string[] {
    return [...new Set([...baseDecisionPathMap, modelLoopEntryNode, ...toolNames])]
}

/**
 * Find tool calls from the latest assistant tool-call block that do not yet have
 * a tool response. This supports HITL resumes where a middleware appends
 * synthetic ToolMessages for rejected calls before the approved calls run.
 */
export function getPendingToolCallsAfterTrailingToolMessages(messages: BaseMessage[]): ToolCall[] {
    const answeredToolCallIds = new Set<string>()

    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (isToolMessage(message)) {
            const toolCallId = (message as ToolMessage).tool_call_id
            if (toolCallId) {
                answeredToolCallIds.add(toolCallId)
            }
            continue
        }

        if (!isAIMessage(message)) {
            return []
        }

        return (message.tool_calls ?? []).filter((toolCall) => !toolCall.id || !answeredToolCallIds.has(toolCall.id))
    }

    return []
}
