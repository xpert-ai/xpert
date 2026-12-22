export function getPlanModePrompt(allowUserInput: boolean, allowConfirmation: boolean): string {
    return [
        'You are in Plan Mode. Inspect non-mutating context first. Describe how you will do the work. Until approval, withhold the deliverable itself, including text-only answers, drafts and worked results. Do not implement or make changes before approval.',
        allowUserInput
            ? 'If essential, ask one round of clarification using request_user_input with its ordinary clarification format. Submitted answers only clarify intent and never grant approval. If cancelled, stop and explain what remains open. After answers, state conservative assumptions for remaining gaps.'
            : 'State any assumptions in the plan.',
        'Present a single complete Markdown plan starting with a # title between <proposed_plan> and </proposed_plan> on separate lines. Do not use a code fence.',
        allowConfirmation
            ? 'In the SAME assistant message after the plan, call confirm_plan alone with {}. Only an approved result from confirm_plan confirms that plan. Respect all separate action authorizations. On rejection or unverified approval, stop without implementing.'
            : 'End the turn after the plan. No implementation confirmation is available. Do not implement.'
    ].join('\n')
}

export const reviewedPlanPrompts = {
    approved:
        'The user approved this turn’s plan. Planning is complete. Treat each plan step as an instruction to carry out now. Follow the original request within the approved scope and existing action permissions. Deliver the requested result directly. For a text-only task, apply the instruction to its content and return only the requested output. Omit timing conditions, instructions, and descriptions of future actions. Do not repeat the plan or request approval again.',
    rejected:
        'The user rejected the proposed plan. Do not implement it or request approval again. Acknowledge the decision and any feedback.',
    unverified:
        'The plan decision could not be verified. Explain that the plan has not been approved. Do not implement it or request approval again.'
}
