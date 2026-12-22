import { ToolMessage } from '@langchain/core/messages'
import { getCallbackManagerForConfig } from '@langchain/core/runnables'
import { DynamicStructuredTool, type ToolRunnableConfig } from '@langchain/core/tools'
import { interrupt } from '@langchain/langgraph'
import {
    REQUEST_USER_INPUT_TOOL_NAME,
    USER_INPUT_FORM_SCHEMA,
    type ClientToolRequest,
    type ClientToolResponse
} from '@xpert-ai/chatkit-types'
import type { ToolDisplayDeclaration } from '@xpert-ai/contracts'
import { userInputDefinition } from './user-input-definition'
import { userInputFailure } from './user-input-error'
import { parseUserInput, type ParsedUserInput } from './user-input-request'
import { resolveUserInputMessage } from './user-input-response'

const title = { en_US: 'Ask for user input', zh_Hans: '向用户提问' }
const display: ToolDisplayDeclaration = {
    tool: REQUEST_USER_INPUT_TOOL_NAME,
    title: (input) =>
        input &&
        typeof input === 'object' &&
        'fields' in input &&
        'title' in input &&
        typeof input.title === 'string' &&
        input.title.length <= USER_INPUT_FORM_SCHEMA.properties.title.maxLength
            ? input.title
            : title
}

export class RequestUserInputTool extends DynamicStructuredTool<
    typeof userInputDefinition.parameters,
    ParsedUserInput,
    unknown,
    ToolMessage
> {
    constructor() {
        super({
            name: REQUEST_USER_INPUT_TOOL_NAME,
            description: userInputDefinition.description,
            schema: userInputDefinition.parameters,
            metadata: { toolName: title, toolDisplay: display },
            func: async (request, _manager, config: ToolRunnableConfig) => {
                const id = config.toolCall.id
                const call = { id, name: this.name, args: request.params }
                const response = await interrupt<ClientToolRequest, ClientToolResponse>({ clientToolCalls: [call] })
                const messages = response?.toolMessages
                if (!Array.isArray(messages)) return userInputFailure(call, this)
                const matches =
                    messages.length === 1 ? messages : messages.filter((message) => message?.tool_call_id === id)
                const reply = matches.length === 1 ? resolveUserInputMessage(matches[0], id, request) : undefined
                if (!reply) return userInputFailure(call, this)
                return new ToolMessage({
                    name: this.name,
                    tool_call_id: id,
                    status: 'success',
                    content: JSON.stringify(reply.content)
                })
            }
        })
    }

    // StructuredTool.invoke supplies the original call. Validate once before suspension;
    // opening a trace before interrupt would leave a duplicate start on checkpoint replay.
    override async call(input: unknown, config?: ToolRunnableConfig): Promise<ToolMessage> {
        const id = config?.toolCall?.id
        if (!id) throw new Error('User input requires a tool call ID')
        const parsed = parseUserInput(input)
        if (!parsed.request) return userInputFailure({ id, name: this.name, args: {} }, this, parsed.issue)
        const result = await this.func(parsed.request, undefined, config)
        if (result.status === 'error') return result
        const callbacks = await getCallbackManagerForConfig({
            ...config,
            metadata: { ...config.metadata, ...this.metadata, tool_call_id: id }
        })
        const run = await callbacks?.handleToolStart(
            this.toJSON(),
            JSON.stringify(input),
            config.runId ?? id,
            undefined,
            undefined,
            undefined,
            this.name
        )
        await run?.handleToolEnd(result)
        return result
    }
}
