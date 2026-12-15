import { XpertTypeEnum } from '@xpert-ai/contracts'
import { createConversationTurn, isPrimaryAgentRun } from './conversation-turn'

const team = { name: 'assistant', slug: 'assistant', type: XpertTypeEnum.Agent, agent: { key: 'main' } }
const agent = { key: 'main', team }
const scope = {
    conversationId: 'conversation',
    threadId: 'thread',
    tenantId: 'tenant',
    userId: 'u',
    xpertId: 'assistant'
}
const options = { isStart: true, execution: { id: 'run' } }

it('recognizes the primary agent independently of which capabilities have been installed', () => {
    expect(isPrimaryAgentRun(options, agent, false)).toBe(true)
    expect(isPrimaryAgentRun(options, agent, true)).toBe(false)
    expect(isPrimaryAgentRun({ ...options, leaderKey: 'main' }, agent, false)).toBe(false)
    expect(isPrimaryAgentRun({ ...options, isStart: false }, agent, false)).toBe(false)
    expect(isPrimaryAgentRun(options, { ...agent, key: 'child' }, false)).toBe(false)
    expect(isPrimaryAgentRun(options, { ...agent, options: { hidden: true } }, false)).toBe(false)
    expect(isPrimaryAgentRun(options, { key: 'main' }, false)).toBe(false)
})
it('keeps the conversation for workers but does not pass on the human request', () => {
    const main = createConversationTurn(options, scope, true)
    expect(main.isPrimaryAgent).toBe(true)
    expect(Object.isFrozen(main)).toBe(true)
    const child = createConversationTurn(options, scope, false)
    expect(child).toMatchObject({ ...scope, isPrimaryAgent: false })
    expect(child).not.toHaveProperty('initiator')
    expect(createConversationTurn(options, { ...scope, threadId: '' }, true)).toBeUndefined()
})
