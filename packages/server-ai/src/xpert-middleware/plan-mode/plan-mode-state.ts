import { isBaseMessage, isHumanMessage } from '@langchain/core/messages'
import { z } from 'zod/v3'

export const planModeState = z.object({
    planDecision: z
        .object({
            decision: z.enum(['approved', 'rejected', 'unverified']),
            turn: z.string(),
            toolCallId: z.string()
        })
        .nullable()
        .default(null)
})

type Decision = NonNullable<z.infer<typeof planModeState>['planDecision']>

// A steer can replace the current human message without starting a new execution.
// The parent turn's approval must never become a decision for the new request.
export function planTurn(state: unknown, config?: { thread_id?: unknown; executionId?: unknown }) {
    if (typeof config?.thread_id !== 'string' || typeof config.executionId !== 'string') return
    if (!state || typeof state !== 'object') return
    const identity = 'inputIdentity' in state ? state.inputIdentity : null
    const inputId = identity && typeof identity === 'object' && 'id' in identity ? identity.id : undefined
    const messages = 'messages' in state && Array.isArray(state.messages) ? state.messages : []
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]
        if (isBaseMessage(message) && isHumanMessage(message)) {
            return JSON.stringify([config.thread_id, config.executionId, inputId, message.id])
        }
    }
    return JSON.stringify([config.thread_id, config.executionId, inputId])
}

export function currentPlanDecision(state: unknown, turn: string | undefined): Decision['decision'] | undefined {
    if (!turn) return
    const parsed = planModeState.safeParse(state)
    const receipt = parsed.success && parsed.data.planDecision
    if (receipt && receipt.turn === turn) return receipt.decision
}
