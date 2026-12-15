import { targetRef, verifyTarget } from './reference'
import { CreationMiddleware } from './creation.middleware'
import { CONVERSATION_TURN } from '../../chat-conversation/conversation-turn'
import type { IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { randomUUID } from 'node:crypto'
jest.mock('@xpert-ai/server-config', () => ({
    ...jest.requireActual('@xpert-ai/server-config'),
    environment: { ...jest.requireActual('@xpert-ai/server-config').environment, secretsEncryptionKey: 'unit-test' }
}))
it('isolates signed targets across actors, creators and conversations', () => {
    const actor = { userId: 'u', tenantId: 't', organizationId: 'o', thread: 'thread', creator: randomUUID() }
    const id = randomUUID(),
        ref = targetRef(actor, id)
    expect(verifyTarget(actor, ref)).toBe(id)
    expect(() => verifyTarget(actor, ref.replace(id, randomUUID()))).toThrow()
    for (const key of Object.keys(actor)) expect(() => verifyTarget({ ...actor, [key]: 'different' }, ref)).toThrow()
    expect(() => verifyTarget(actor, targetRef(actor, actor.creator))).toThrow()
})
it('only compiles authoring tools for an explicitly advanced main agent', () => {
    const advanced = { tools: jest.fn(() => []) }
    const middleware = new CreationMiddleware(null, advanced as never)
    const context: IAgentMiddlewareContext = { tools: new Map(), tenantId: 't', userId: 'u', runtime: null, node: null }
    expect(middleware.createMiddleware({ mode: 'advanced' }, context).tools).toBeUndefined()
    const main = {
        ...context,
        [CONVERSATION_TURN]: {
            isStart: true,
            isPrimaryAgent: true,
            conversationId: 'c',
            threadId: 't',
            tenantId: 't',
            userId: 'u',
            executionId: 'run'
        }
    }
    expect(middleware.createMiddleware({}, main).tools).toHaveLength(3)
    expect(advanced.tools).not.toHaveBeenCalled()
    middleware.createMiddleware({ mode: 'advanced' }, main)
    expect(advanced.tools).toHaveBeenCalledTimes(1)
    expect(middleware.getToolNames({ mode: 'advanced' })).toContain('editXpert')
})
