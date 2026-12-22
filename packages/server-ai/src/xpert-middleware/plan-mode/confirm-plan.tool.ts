import { createHash } from 'node:crypto'
import { isAIMessage, isBaseMessage, ToolMessage } from '@langchain/core/messages'
import { tool } from '@langchain/core/tools'
import { Command, interrupt } from '@langchain/langgraph'
import type { HITLRequest, HITLResponse } from '@xpert-ai/chatkit-types'
import { z } from 'zod'
import { isPlanModeEnabledFromState } from '../../shared/agent/plan-mode'
import { CONFIRM_PLAN } from './constants'
import { currentPlanDecision, planTurn } from './plan-mode-state'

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

const planFormat =
    'The entire assistant text must follow this exact layout with no preface or trailing commentary:\n<proposed_plan>\n# Plan title\nSteps describing the method, without the deliverable or final answer.\n</proposed_plan>\nCall confirm_plan alone with {} in that same message.'

export function createConfirmPlanTool() {
    return tool(
        async (_input, config) => {
            const { runtimeState, tool_call_id, thread_id, executionId } = config.configurable ?? {}
            const turn = planTurn(runtimeState, config.configurable)
            if (currentPlanDecision(runtimeState, turn)) {
                return JSON.stringify({
                    code: 'PLAN_ALREADY_REVIEWED',
                    executed: false,
                    presentedToUser: false,
                    reason: 'Use the existing decision. Do not request another review for this turn.'
                })
            }
            const plan =
                isPlanModeEnabledFromState(runtimeState) && tool_call_id && thread_id && executionId
                    ? currentPlan(runtimeState, tool_call_id)
                    : undefined
            if (!plan || !turn) {
                return JSON.stringify({
                    code: 'PLAN_REQUIRED',
                    approved: false,
                    presentedToUser: false,
                    executed: false,
                    reason: planFormat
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
            const decision =
                result.success && result.data.toolCallId === toolCallId ? result.data.decisions[0] : undefined
            const approved = decision?.type === 'approve'
            const content = {
                approved,
                executed: false,
                next: approved
                    ? 'Approval is complete. Perform the approved task now and return the result directly. No further review is needed for this plan.'
                    : 'Stop without implementing this plan.',
                ...(!decision ? { code: 'PLAN_DECISION_UNVERIFIED' } : {}),
                ...(decision?.type === 'reject' && decision.message ? { feedback: decision.message } : {})
            }
            return new Command({
                update: {
                    planDecision: {
                        turn,
                        toolCallId,
                        decision: !decision ? 'unverified' : approved ? 'approved' : 'rejected'
                    },
                    messages: [
                        new ToolMessage({
                            name: CONFIRM_PLAN,
                            tool_call_id,
                            status: decision ? 'success' : 'error',
                            content: JSON.stringify(content)
                        })
                    ]
                }
            })
        },
        {
            name: CONFIRM_PLAN,
            description:
                'Zero arguments. Always call confirm_plan alone with exactly {}. No changeSummary or other fields. Put only the complete <proposed_plan> block in the assistant message. Wait for the user’s decision.',
            schema: z.object({}).strict().describe('Empty object {}. This tool accepts no arguments.'),
            metadata: { toolName: { en_US: 'Confirm plan', zh_Hans: '确认计划' } }
        }
    )
}
