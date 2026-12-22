import type { ToolMessage } from '@langchain/core/messages'
import {
    REQUEST_USER_INPUT_RESULT_TYPE,
    REQUEST_USER_INPUT_TOOL_NAME,
    validateUserInputValues,
    type ClientToolMessageInput,
    type RequestUserInputResult
} from '@xpert-ai/chatkit-types'
import { z } from 'zod'
import type { ParsedUserInput } from './user-input-request'

const answers = z.array(z.object({ id: z.string(), type: z.enum(['option', 'other']), value: z.string() }))
const responseSchema = z.object({
    type: z.literal(REQUEST_USER_INPUT_RESULT_TYPE),
    requestId: z.string(),
    status: z.enum(['submitted', 'cancelled']),
    answers: z.unknown(),
    values: z.unknown()
})

function resolveAnswers(
    input: ParsedUserInput,
    response: z.infer<typeof responseSchema>
): RequestUserInputResult | undefined {
    const result: RequestUserInputResult = {
        type: REQUEST_USER_INPUT_RESULT_TYPE,
        requestId: response.requestId,
        status: response.status,
        schemaVersion: 1,
        purpose: 'clarification',
        answers: []
    }
    if (input.kind === 'form') {
        result.form = input.params
        if (response.status === 'submitted') {
            const parsed = validateUserInputValues(input.params, response.values)
            if (!parsed.valid) return
            result.values = parsed.values
        }
    } else if (response.status === 'submitted') {
        const parsed = answers.safeParse(response.answers)
        if (!parsed.success || parsed.data.length !== input.params.questions.length) return
        const byId = new Map(parsed.data.map((answer) => [answer.id, answer]))
        if (byId.size !== parsed.data.length) return
        for (const question of input.params.questions) {
            const answer = byId.get(question.id)
            if (!answer || !answer.value.trim()) return
            const option = question.options.find(({ label }) => label === answer.value)
            if (answer.type === 'option' && !option) return
            result.answers.push({
                id: question.id,
                type: answer.type,
                value: answer.value,
                question: question.question,
                ...(answer.type === 'option' ? { label: option.label, description: option.description } : {})
            })
        }
    }
    return result
}

export function resolveUserInputMessage(
    message: ClientToolMessageInput | ToolMessage,
    callId: string,
    input: ParsedUserInput
): ClientToolMessageInput | undefined {
    if (!callId || !message || message.status === 'error' || (message.tool_call_id && message.tool_call_id !== callId))
        return
    let content: unknown = message.content
    if (typeof content === 'string') {
        try {
            content = JSON.parse(content)
        } catch {
            return
        }
    }
    const parsed = responseSchema.safeParse(content)
    if (!parsed.success || parsed.data.requestId !== callId) return
    const result = resolveAnswers(input, parsed.data)
    if (!result) return
    return { tool_call_id: callId, name: REQUEST_USER_INPUT_TOOL_NAME, status: 'success', content: result }
}
