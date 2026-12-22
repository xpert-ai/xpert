import { HumanMessage, AIMessage } from '@langchain/core/messages'
import { currentPlanDecision, planTurn } from './plan-mode-state'

const config = { thread_id: 'thread', executionId: 'execution' }
const messages = [new HumanMessage({ id: 'turn', content: 'Plan a task' })]
const inputIdentity = { id: 'original' }
const turn = planTurn({ messages, inputIdentity }, config)
const receipt = { planDecision: { turn, toolCallId: 'call', decision: 'approved' } }

describe('reviewed plan scope', () => {
    it('keeps the decision during the original turn but not after steer, new input or another execution', () => {
        expect(
            currentPlanDecision(
                receipt,
                planTurn({ messages: [...messages, new AIMessage('text')], inputIdentity }, config)
            )
        ).toBe('approved')
        for (const changed of [
            planTurn(
                { messages: [...messages, new HumanMessage({ id: 'steer', content: 'changed' })], inputIdentity },
                config
            ),
            planTurn({ messages, inputIdentity: { id: 'next' } }, config),
            planTurn({ messages, inputIdentity }, { ...config, thread_id: 'other' }),
            planTurn({ messages, inputIdentity }, { ...config, executionId: 'other' }),
            planTurn({ messages, inputIdentity }, {})
        ])
            expect(currentPlanDecision(receipt, changed)).toBeUndefined()
    })
    it('does not accept empty or malformed decisions', () => {
        for (const state of [
            {},
            { planDecision: { turn, decision: 'approved' } },
            { planDecision: { turn, decision: true, toolCallId: 'call' } }
        ]) {
            expect(currentPlanDecision(state, turn)).toBeUndefined()
        }
    })
})
