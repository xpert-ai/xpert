import {
    REQUEST_USER_INPUT_TOOL_NAME,
    isClientToolRequest,
    isRequestUserInputForm,
    isRequestUserInputQuestions
} from '@xpert-ai/chatkit-types'
import type { TSensitiveOperation } from '@xpert-ai/contracts'

/** Only expose question text from a recognized ChatKit request, never raw tool arguments. */
export function pendingUserInput(
    task: NonNullable<TSensitiveOperation['tasks']>[number]
): { title?: string; description?: string } | undefined {
    for (const { value } of task.interrupts ?? []) {
        if (!isClientToolRequest(value)) continue
        for (const call of value.clientToolCalls) {
            if (call?.name !== REQUEST_USER_INPUT_TOOL_NAME) continue
            if (isRequestUserInputForm(call.args)) {
                return { title: call.args.title, description: call.args.description }
            }
            if (isRequestUserInputQuestions(call.args)) {
                const [title, ...rest] = call.args.questions.map((item) => item.question.trim())
                return { title, description: rest.join(' · ') || undefined }
            }
        }
    }
    if (task.name === REQUEST_USER_INPUT_TOOL_NAME || task.info?.name === REQUEST_USER_INPUT_TOOL_NAME) return {}
}
