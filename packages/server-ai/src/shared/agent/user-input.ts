// Register one stable tool contract. Runtime state selects the allowed protocol;
// response purpose is derived from the server request, never the client response.
import { SystemMessage } from '@langchain/core/messages'
import { t } from 'i18next'
import {
    isRequestUserInputForm,
    isRequestUserInputQuestions,
    REQUEST_USER_INPUT_TOOL_NAME,
    USER_INPUT_FORM_SCHEMA,
    USER_INPUT_QUESTIONS_SCHEMA,
    validateUserInputValues,
    type RequestUserInputResult
} from '@xpert-ai/chatkit-types'
import type { AgentMiddleware, IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import type { ToolDisplayDeclaration } from '@xpert-ai/contracts'
import type {
    ClientToolMiddleware,
    ClientToolMessageResolver,
    ClientToolMiddlewareConfig
} from '../../xpert-middleware/client-tool.middleware'
import { isPlanModeEnabledFromState, PLAN_MODE_REQUEST_USER_INPUT_SCHEMA } from './plan-mode'
import { isPlanModeUserInput, resolveQuestionUserInputMessage } from './user-input-plan'

export const REQUEST_USER_INPUT_MIDDLEWARE_NAME = 'RequestUserInputMiddleware'
export const REQUEST_USER_INPUT_SCHEMA = {
    type: 'object',
    properties: { ...USER_INPUT_FORM_SCHEMA.properties, ...PLAN_MODE_REQUEST_USER_INPUT_SCHEMA.properties },
    additionalProperties: false,
    oneOf: [USER_INPUT_FORM_SCHEMA, USER_INPUT_QUESTIONS_SCHEMA, PLAN_MODE_REQUEST_USER_INPUT_SCHEMA]
}

function invalidInput() {
    return new Error(
        t('server-ai:UserInput.InvalidResponse', {
            defaultValue: 'The user input response is invalid. Please submit the requested fields again.'
        })
    )
}

export const resolveUserInputMessage: ClientToolMessageResolver = (message, call, executeClientTool) => {
    const form = call.args
    if (isRequestUserInputQuestions(form) || isPlanModeUserInput(form))
        return resolveQuestionUserInputMessage(message, call, executeClientTool)
    if (!isRequestUserInputForm(form) || form.mode !== 'blocking') throw invalidInput()
    let content: unknown = message.content
    if (typeof content === 'string') {
        try {
            content = JSON.parse(content)
        } catch {
            throw invalidInput()
        }
    }
    if (
        !content ||
        typeof content !== 'object' ||
        !('type' in content) ||
        content.type !== 'request_user_input_result' ||
        !('requestId' in content) ||
        content.requestId !== call.id ||
        !('status' in content) ||
        (content.status !== 'submitted' && content.status !== 'cancelled')
    )
        throw invalidInput()
    const result: RequestUserInputResult = {
        type: 'request_user_input_result',
        schemaVersion: 1,
        requestId: call.id,
        purpose: 'clarification',
        status: content.status,
        answers: [],
        form
    }
    if (content.status === 'submitted') {
        const parsed = validateUserInputValues(form, 'values' in content ? content.values : undefined)
        if (!parsed.valid) throw invalidInput()
        result.values = parsed.values
    }
    return { tool_call_id: call.id, name: REQUEST_USER_INPUT_TOOL_NAME, status: 'success', content: result }
}

export async function createUserInputMiddleware(
    clientTools: ClientToolMiddleware,
    context: IAgentMiddlewareContext
): Promise<AgentMiddleware> {
    const config: ClientToolMiddlewareConfig = {
        clientTools: [
            {
                name: REQUEST_USER_INPUT_TOOL_NAME,
                description:
                    'Ask for ordinary clarification when no available tool can collect the missing information. Prefer a dedicated interaction or a task tool with built-in selection for managed resources. Never rebuild a dynamic or paginated resource picker from tool output. In ordinary runs, use schemaVersion 1, mode blocking, purpose clarification with either questions or fields. Each question has a Markdown question body, a short header, a stable id, and 2 or 3 options (label and description); the user can always write a free-text answer. Use fields for structured typed input. In Plan Mode, use unversioned questions for plan clarification or the final implement_plan confirmation. Argument formats are mutually exclusive.',
                schema: JSON.stringify(REQUEST_USER_INPUT_SCHEMA)
            }
        ],
        resolveClientToolMessage: resolveUserInputMessage
    }
    const middleware = await clientTools.createMiddleware(config, context)
    const title = { en_US: 'Ask for user input', zh_Hans: '向用户提问' }
    const display: ToolDisplayDeclaration = {
        tool: REQUEST_USER_INPUT_TOOL_NAME,
        title: (input) => (isRequestUserInputForm(input) ? input.title : title)
    }
    for (const tool of middleware.tools ?? []) {
        if (tool.name === REQUEST_USER_INPUT_TOOL_NAME) {
            tool.metadata = { ...tool.metadata, toolName: title, toolDisplay: display }
        }
    }
    const wrapToolCall = middleware.wrapToolCall
    return {
        ...middleware,
        wrapToolCall: async (request, handler) => {
            if (request.toolCall.name === REQUEST_USER_INPUT_TOOL_NAME) {
                const args = request.toolCall.args
                if (isPlanModeEnabledFromState(request.state)) {
                    if (!isPlanModeUserInput(args)) throw invalidInput()
                } else {
                    if (!isRequestUserInputForm(args) && !isRequestUserInputQuestions(args)) throw invalidInput()
                    if (args.mode !== 'blocking')
                        throw new Error(
                            t('server-ai:UserInput.UnsupportedMode', {
                                defaultValue: 'Non-blocking user input is not supported by this runtime.'
                            })
                        )
                }
            }
            return wrapToolCall ? wrapToolCall(request, handler) : handler(request)
        },
        wrapModelCall: (request, handler) => {
            if (!request.tools.some((tool) => tool.name === REQUEST_USER_INPUT_TOOL_NAME)) return handler(request)
            const content = request.systemMessage?.content ?? ''
            const prompt =
                'First inspect available context and tool descriptions. Prefer a task tool that can request missing inputs itself, or a dedicated selection tool for explicit selection. Never turn a partial or permission-scoped resource list into form options. For essential information that still needs ordinary clarification, use request_user_input with schemaVersion 1, mode blocking and purpose clarification. For a choice or short clarification, use questions: 1 to 3 entries with id, header, a Markdown question body, and 2 or 3 options containing label and description. The user can always write a custom answer; do not add an Other option. Prefer one focused question with two useful options. For typed structured data, use title and fields instead. Never combine questions and fields. Ask only relevant missing information and batch related questions. Do not collect secrets. A cancelled result means the user did not answer: explain the limitation or proceed only with safe, explicit assumptions; do not immediately repeat the same request. A submitted answer supplies information only, never action approval. Ordinary conversations may clarify again when new information warrants it.'
            return handler({
                ...request,
                systemMessage: new SystemMessage({
                    content:
                        typeof content === 'string'
                            ? `${content}\n\n${prompt}`
                            : [...content, { type: 'text', text: prompt }]
                })
            })
        }
    }
}
