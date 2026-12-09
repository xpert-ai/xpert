import { scopedPipelineCommands } from './pipeline-commands'
import type { ProjectPipelineCommandsApi } from '@xpert-ai/plugin-sdk'
import type { ConversationTurn } from '../../../chat-conversation/conversation-turn'

describe('invocation-bound Pipeline commands', () => {
    const actor = { tenantId: 'tenant', organizationId: 'organization', userId: 'user' }
    const context = { actor, projectId: 'project' }
    const input = { bindingId: 'binding', triggerKey: 'request', context: {}, title: 'Report' }
    const turn: ConversationTurn = {
        ...actor,
        conversationId: 'conversation',
        threadId: 'branch',
        executionId: 'execution',
        isStart: true
    }
    function setup() {
        const api: ProjectPipelineCommandsApi = {
            configure: jest.fn(),
            start: jest.fn(),
            decide: jest.fn(),
            nextRound: jest.fn(),
            cancel: jest.fn(),
            retry: jest.fn()
        }
        const execute = jest.fn()
        const scope = { ...actor, projectId: 'project', xpertId: 'assistant' }
        return { api, execute, scope, scoped: scopedPipelineCommands(api, { execute }, scope, turn) }
    }
    it('captures one trusted invocation and uses the host command, not a global start fallback', () => {
        const f = setup()
        f.scope.projectId = 'other'
        f.scoped.start(context, input)
        expect(f.execute.mock.calls[0][0]).toMatchObject({
            context,
            request: input,
            turn,
            scope: { projectId: 'project' }
        })
        expect(f.api.start).not.toHaveBeenCalled()
    })
    it.each(['userId', 'tenantId', 'organizationId'] as const)('rejects a caller override of %s', (key) => {
        const f = setup()
        expect(() => f.scoped.start({ ...context, actor: { ...actor, [key]: 'other' } }, input)).toThrow()
        expect(f.execute).not.toHaveBeenCalled()
    })
    it('keeps separate invocations and background starts separate', () => {
        const f = setup(),
            other = { ...turn, threadId: 'other-branch' }
        scopedPipelineCommands(f.api, { execute: f.execute }, { ...actor, projectId: 'project' }, other).start(
            context,
            input
        )
        f.scoped.start(context, input)
        expect(f.execute.mock.calls.map(([command]) => command.turn.threadId)).toEqual(['other-branch', 'branch'])
        scopedPipelineCommands(f.api, { execute: f.execute }, { ...actor, projectId: 'project' }).start(context, input)
        expect(f.api.start).toHaveBeenCalledTimes(1)
    })
})
