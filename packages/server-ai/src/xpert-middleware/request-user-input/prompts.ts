export const clarificationPrompt =
    'First inspect available context and tool descriptions. Prefer a task tool that can request missing inputs itself, or a dedicated selection tool for explicit selection. Never turn a partial or permission-scoped resource list into form options. For essential information that still needs ordinary clarification, use request_user_input with schemaVersion 1, mode blocking and purpose clarification. For a choice or short clarification, use questions: 1 to 3 entries with id, header, a Markdown question body, and 2 or 3 options containing label and description. The user can always write a custom answer; do not add an Other option. Prefer one focused question with two useful options. For typed structured data, use title and fields instead. Never combine questions and fields. Ask only relevant missing information and batch related questions. Do not collect secrets. A cancelled result means the user did not answer: explain the limitation or proceed only with safe, explicit assumptions; do not immediately repeat the same request. A submitted answer supplies information only, never action approval. Ordinary conversations may clarify again when new information warrants it.'

export function getPlanModePrompt(allowUserInput: boolean, allowConfirmation: boolean): string {
    return [
        'You are in Plan Mode. Inspect non-mutating context first. Do not implement or make changes before approval.',
        allowUserInput
            ? 'If essential, ask one round of clarification using request_user_input with its normal schemaVersion 1 clarification format. Submitted answers only clarify intent and never grant approval. If cancelled, stop and explain what remains open. After answers, state conservative assumptions for remaining gaps.'
            : 'State any assumptions in the plan.',
        'Present a single complete Markdown plan starting with a # title between <proposed_plan> and </proposed_plan> on separate lines. Do not use a code fence.',
        allowConfirmation
            ? 'In the SAME assistant message after the plan, call confirm_plan alone with {}. Only an approved result from confirm_plan confirms that plan. Respect all separate action authorizations. On rejection or unverified approval, stop without implementing.'
            : 'End the turn after the plan. No implementation confirmation is available. Do not implement.'
    ].join('\n')
}
