import { delegationDisplay, delegationInput, publicTaskTitle } from './delegation-title'
import { agentRunIdentity } from '../stream/agent-run-identity'
import { runtimeAgentRunSummary } from '../../ai/agent-run-summary'

describe('public delegation titles', () => {
    it('keeps the opt-in display label separate from the task and handles business parameters', () => {
        const args = { taskTitle: '  Review   bond ', input: 'private task', taskId: '7' }
        expect(delegationDisplay(args)).toEqual({ taskTitle: 'Review bond' })
        expect(delegationInput(args)).toEqual({ input: 'private task', taskId: '7' })
        expect(delegationDisplay(args, [{ name: 'taskTitle' }])).toEqual({})
        expect(delegationInput(args, [{ name: 'taskTitle' }])).toBe(args)
        expect(delegationDisplay({ input: 'private task' })).toEqual({})
        expect(agentRunIdentity({ invocationKind: 'external_assistant', ...args })).toEqual({
            invocationKind: 'external_assistant',
            taskTitle: 'Review bond'
        })
        expect(runtimeAgentRunSummary({ id: 'run', invocationKind: 'sub_agent', ...args })).toMatchObject({
            taskTitle: 'Review bond'
        })
    })
    it.each([null, {}, ' ', 'x'.repeat(121), 'line\nbreak', 'spoof\u202E'])(
        'drops unsafe or missing values',
        (value) => {
            expect(publicTaskTitle(value)).toBeUndefined()
            expect(delegationDisplay({ taskTitle: value })).toEqual({})
        }
    )
})
