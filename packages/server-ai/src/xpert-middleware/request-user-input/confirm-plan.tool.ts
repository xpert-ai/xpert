import { createHash } from 'node:crypto'
import { isAIMessage, isBaseMessage } from '@langchain/core/messages'
import { tool } from '@langchain/core/tools'
import { interrupt } from '@langchain/langgraph'
import type { HITLRequest, HITLResponse } from '@xpert-ai/chatkit-types'
import { z } from 'zod'
import { isPlanModeEnabledFromState } from '../../shared/agent/plan-mode'
import { CONFIRM_PLAN } from './constants'

function currentPlan(state: unknown, id: string): string | undefined {
    if (!state || typeof state !== 'object' || !('messages' in state) || !Array.isArray(state.messages)) return
    const message = state.messages.at(-1)
    if (!message || !isBaseMessage(message) || !isAIMessage(message)) return
    const calls = message.tool_calls
    if (calls?.length !== 1 || calls[0].name !== CONFIRM_PLAN || calls[0].id !== id) return
    const text = message.text.trim()
    // Do not reuse another turn's plan, a partial block, or a quoted example.
    const match = /^<proposed_plan>\s*\n(#[ \t]+[^\r\n]+\r?\n[\s\S]+?)\r?\n<\/proposed_plan>$/.exec(text)
    if (!match || /<\/?proposed_plan>/.test(match[1]) || !match[1].slice(match[1].indexOf('\n')).trim()) return
    return match[1].trim()
}

const answer = z
    .object({
        toolCallId: z.string(),
        decisions: z.tuple([
            z.discriminatedUnion('type', [
                z.object({ type: z.literal('approve') }).strict(),
                z.object({ type: z.literal('reject'), message: z.string().optional() }).strict()
            ])
        ])
    })
    .strict()

export function createConfirmPlanTool() {
    return tool(
        async (_input, config) => {
            const { runtimeState, tool_call_id, thread_id, executionId } = config.configurable ?? {}
            const plan =
                isPlanModeEnabledFromState(runtimeState) && tool_call_id && thread_id && executionId
                    ? currentPlan(runtimeState, tool_call_id)
                    : undefined
            if (!plan) {
                return JSON.stringify({
                    code: 'PLAN_REQUIRED',
                    approved: false,
                    presentedToUser: false,
                    executed: false,
                    reason: 'In Plan Mode present one complete <proposed_plan> block with a Markdown # title and details in this same message and call confirm_plan alone with {}.'
                })
            }

            // A resumed tool recomputes this opaque correlation ID from the checkpoint.
            // Even reused model call IDs cannot carry approval to another plan or execution.
            const toolCallId = createHash('sha256')
                .update(JSON.stringify([thread_id, executionId, tool_call_id, plan]))
                .digest('hex')
            const request: HITLRequest = {
                toolCallId,
                actionRequests: [{ name: CONFIRM_PLAN, args: {}, description: plan }],
                reviewConfigs: [{ actionName: CONFIRM_PLAN, allowedDecisions: ['approve', 'reject'] }]
            }
            const result = answer.safeParse(await interrupt<HITLRequest, HITLResponse>(request))
            if (!result.success || result.data.toolCallId !== toolCallId) {
                return JSON.stringify({ code: 'PLAN_DECISION_UNVERIFIED', approved: false, executed: false })
            }
            const decision = result.data.decisions[0]
            return JSON.stringify({
                approved: decision.type === 'approve',
                executed: false,
                ...(decision.type === 'reject' && decision.message ? { feedback: decision.message } : {})
            })
        },
        {
            name: CONFIRM_PLAN,
            description:
                'Request human approval of the complete <proposed_plan> in this same message. Call alone with {}. This neither executes the plan nor grants permissions.',
            schema: z.object({}).strict(),
            metadata: { toolName: { en_US: 'Confirm plan', zh_Hans: '确认计划' } }
        }
    )
}
