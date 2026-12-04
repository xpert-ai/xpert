import {
    isAIMessage,
    isToolMessage,
    type AIMessage,
    type BaseMessage,
    type ToolMessage
} from '@langchain/core/messages'

// System context does not start a conversation turn. Keep calls and replies paired
// even when another middleware injects guidance between or after their messages.
export function currentToolRound(messages: readonly BaseMessage[]): {
    start: number
    request?: AIMessage
    replies: ToolMessage[]
} {
    const replies: ToolMessage[] = []
    let start = messages.length
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index]
        if (message.getType() === 'system') continue
        if (isToolMessage(message)) {
            start = index
            replies.unshift(message)
            continue
        }
        if (
            isAIMessage(message) &&
            (replies.length || message.tool_calls?.length || message.invalid_tool_calls?.length)
        )
            return { start: index, request: message, replies }
        break
    }
    return { start, replies }
}
