import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { ToolMessage } from '@langchain/core/messages'
import type { ToolCall } from '@langchain/core/messages/tool'
import { ChatMessageEventTypeEnum } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { toolErrorEvent } from '../../xpert-agent/tool-presentation'
import type { UserInputIssue } from './user-input-request'

const messages = {
    Shape: 'Use schemaVersion 1 (integer), mode blocking, purpose clarification. Provide questions or title with fields. Use native JSON arrays for questions, fields and options. Do not encode numbers or arrays as strings.',
    Mixed: 'Questions and fields are mutually exclusive. Use only one format.',
    Title: 'For ordinary questions remove the top-level title. Put the short heading in each question’s header.',
    Description: 'Remove the top-level description. Use the question body or option descriptions.',
    Mode: 'Only blocking mode is supported.',
    Unique: 'IDs and option labels or values must be unique within the same list.',
    Range: 'The lower bound cannot exceed the upper bound.',
    Length: 'Shorten the specified text to fit the UTF-16 length limit.',
    Finite: 'Enter a finite numeric bound.',
    Syntax: 'Check the specified input against the tool’s parameter schema.',
    Field: 'Check field IDs, labels, type and applicable bounds. Only select and multiselect require options.',
    Questions:
        'Use one to three questions with id, header, question and two or three options with label and description.',
    NotPresented:
        'The assistant generated an invalid question. No question was shown and you do not need to resubmit anything.',
    InvalidReply: 'The reply could not be verified against the original question. No answer was accepted.'
}

function describe(key: keyof typeof messages) {
    return t('server-ai:UserInput.' + key, { defaultValue: messages[key] }) || messages[key]
}

export async function userInputFailure(
    call: ToolCall,
    tool: Parameters<typeof toolErrorEvent>[2],
    issue?: UserInputIssue
) {
    const visible = describe(issue ? 'NotPresented' : 'InvalidReply')
    // Keep untrusted arguments and answers out of the public event and its title.
    await dispatchCustomEvent(
        ChatMessageEventTypeEnum.ON_TOOL_ERROR,
        toolErrorEvent({ name: call.name, id: call.id, args: {} }, visible, tool)
    )
    const failure = issue
        ? {
              code: 'INVALID_QUESTION_ARGUMENTS',
              phase: 'request',
              executed: false,
              presentedToUser: false,
              path: issue.path,
              reason: describe(issue.problem)
          }
        : { code: 'INVALID_QUESTION_RESPONSE', phase: 'response', accepted: false, reason: visible }
    return new ToolMessage({
        tool_call_id: call.id ?? '',
        name: call.name,
        status: 'error',
        content: JSON.stringify(failure)
    })
}
