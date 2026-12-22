import { createInvokeHarness, createGraph, createCompiledGraph, consumeStream } from './invoke.test-fixture'
jest.mock('i18next', () => ({ ...jest.requireActual('i18next'), t: (key: string) => key }))
import { Subscriber } from 'rxjs'
import { WorkflowNodeTypeEnum, type IWFNMiddleware, type IXpertAgent, type TXpertGraph } from '@xpert-ai/contracts'
import { XpertAgentInvokeCommand } from '../invoke.command'
import { CompileGraphCommand } from '../compile-graph.command'
import { PLAN_MODE_MIDDLEWARE } from '../../../xpert-middleware/plan-mode/constants'

function fixture(enabled: boolean, agentOptions?: IXpertAgent['options'], provider = PLAN_MODE_MIDDLEWARE) {
    const harness = createInvokeHarness()
    const graph = createGraph()
    const compiled = createCompiledGraph(graph)
    const middleware: IWFNMiddleware = {
        id: 'input',
        key: 'input',
        type: WorkflowNodeTypeEnum.MIDDLEWARE,
        provider,
        required: true
    }
    const definition: TXpertGraph = {
        nodes: enabled
            ? [
                  {
                      type: 'workflow',
                      key: 'input',
                      position: { x: 0, y: 0 },
                      entity: middleware
                  }
              ]
            : [],
        connections: enabled ? [{ key: 'agent-1/input', type: 'workflow', from: 'agent-1', to: 'input' }] : []
    }
    harness.commandBus.execute.mockImplementation(async (command: unknown) => {
        if (command instanceof CompileGraphCommand)
            return {
                ...compiled,
                agent: { ...compiled.agent, options: agentOptions },
                xpertGraph: definition
            }
        return null
    })
    const invoke = (source: 'human' | 'options' | 'off') =>
        harness.handler.execute(
            new XpertAgentInvokeCommand(
                { human: { input: 'Plan this change', ...(source === 'human' ? { planMode: true } : {}) } },
                'agent-1',
                { id: 'xpert-1', workspaceDataScope: 'user' },
                {
                    isDraft: true,
                    thread_id: 'thread-1',
                    execution: { id: 'execution-1', threadId: 'thread-1' },
                    rootExecutionId: 'execution-1',
                    subscriber: new Subscriber<MessageEvent>(),
                    store: null,
                    ...(source === 'options' ? { planMode: true } : {})
                }
            )
        )
    return { ...harness, graph, invoke }
}

describe('Plan Mode invocation admission', () => {
    afterEach(() => {
        jest.restoreAllMocks()
        jest.clearAllMocks()
    })

    it('rejects Plan Mode before model execution without the capability', async () => {
        const f = fixture(false)
        await expect(f.invoke('human')).rejects.toThrow('server-ai:PlanMode.RequiresCapability')
        expect(f.graph.streamEvents).not.toHaveBeenCalled()
        expect(f.executionCancelService.unregister).toHaveBeenCalledWith('execution-1')
    })

    it('does not infer Plan Mode from a previously combined question capability', async () => {
        const f = fixture(true, {}, 'RequestUserInputMiddleware')
        await expect(f.invoke('human')).rejects.toThrow('server-ai:PlanMode.RequiresCapability')
        expect(f.graph.streamEvents).not.toHaveBeenCalled()
    })

    it('delivers Plan Mode through runtime state when enabled', async () => {
        const f = fixture(true)
        await consumeStream(await f.invoke('human'))
        expect(f.graph.streamEvents.mock.calls[0][0]).toMatchObject({ human: { planMode: true } })
    })

    it.each(['off', 'options'] as const)(
        'preserves ordinary invocation without the capability (%s)',
        async (source) => {
            const f = fixture(false)
            await consumeStream(await f.invoke(source))
            expect(f.graph.streamEvents).toHaveBeenCalledTimes(1)
            expect(f.graph.streamEvents.mock.calls[0][0].human.planMode).toBeUndefined()
        }
    )

    it.each<NonNullable<IXpertAgent['options']>>([{ hidden: true }, { structuredOutputMethod: 'jsonMode' }])(
        'rejects unsupported Agent options for Plan Mode: %j',
        async (options) => {
            const f = fixture(true, options)
            await expect(f.invoke('human')).rejects.toThrow('server-ai:PlanMode.UnsupportedAgent')
            expect(f.graph.streamEvents).not.toHaveBeenCalled()
        }
    )
})
