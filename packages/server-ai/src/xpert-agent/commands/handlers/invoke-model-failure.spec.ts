import { createInvokeHarness, createGraph, createCompiledGraph, consumeStream } from './invoke.test-fixture'
import { Subscriber } from 'rxjs'
import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages'
import { GraphRecursionError, NodeInterrupt } from '@langchain/langgraph'
import { AgentInvocationAuthorizationError } from '../../../agent-invocation/invocation-errors'
import { ExecutionCancelledError } from '../../../execution-control/execution-cancelled.error'
import { channelName, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { CompileGraphCommand } from '../compile-graph.command'
import { XpertAgentInvokeCommand } from '../invoke.command'
import { XpertAgentExecutionUpsertCommand } from '../../../xpert-agent-execution/commands'

it('propagates a model-call failure from the graph without recording a successful Agent invocation', async () => {
    const { handler, commandBus } = createInvokeHarness()
    const providerError = new Error('Provider rejected the model request')
    const graph = createGraph(
        (async function* () {
            throw providerError
        })()
    )
    commandBus.execute.mockImplementation(async (command: unknown) => {
        if (command instanceof CompileGraphCommand) return createCompiledGraph(graph)
        return null
    })
    const stream = await handler.execute(
        new XpertAgentInvokeCommand(
            { human: { input: 'Hello' } },
            'agent-1',
            { id: 'xpert-1', workspaceDataScope: 'user' },
            {
                isDraft: false,
                thread_id: 'thread-1',
                rootExecutionId: 'execution-1',
                execution: { id: 'execution-1', threadId: 'thread-1' },
                subscriber: new Subscriber<MessageEvent>(),
                store: null
            }
        )
    )

    await expect(consumeStream(stream)).rejects.toBe(providerError)
    const updates = commandBus.execute.mock.calls
        .map(([command]) => command)
        .filter(
            (command): command is XpertAgentExecutionUpsertCommand =>
                command instanceof XpertAgentExecutionUpsertCommand
        )
    expect(updates.some(({ execution }) => execution.status === XpertAgentExecutionStatusEnum.SUCCESS)).toBe(false)
    expect(graph.getState).toHaveBeenCalled()
})

describe('unconfirmed tool results at an Agent failure', () => {
    const calls = new AIMessage({
        content: '',
        tool_calls: ['first', 'last'].map((id) => ({ id, name: 'read', args: {}, type: 'tool_call' as const }))
    })
    const answered = new ToolMessage({ tool_call_id: 'first', content: 'denied', status: 'error' })
    const pending = [calls, answered]
    async function fail(error: Error, messages: Array<AIMessage | ToolMessage | HumanMessage>, interrupt = false) {
        const { handler, commandBus, i18nService } = createInvokeHarness()
        i18nService.t.mockImplementation((key: string) =>
            key === 'xpert.Error.RecursionLimitReached' ? 'limit reached' : 'unconfirmed tools'
        )
        const graph = createGraph(
            (async function* () {
                throw error
            })()
        )
        graph.getState.mockResolvedValue({
            ...(await graph.getState()),
            values: { [channelName('agent-1')]: { messages } },
            tasks: interrupt ? [{ interrupts: [{}] }] : []
        })
        commandBus.execute.mockImplementation(async (command: unknown) =>
            command instanceof CompileGraphCommand ? createCompiledGraph(graph) : null
        )
        const warning = jest.fn()
        const stream = await handler.execute(
            new XpertAgentInvokeCommand(
                { human: { input: 'hi' } },
                'agent-1',
                { id: 'xpert-1', workspaceDataScope: 'user' },
                {
                    isDraft: false,
                    thread_id: 'thread-1',
                    rootExecutionId: 'execution-1',
                    execution: { id: 'execution-1', threadId: 'thread-1' },
                    subscriber: new Subscriber<MessageEvent>(),
                    store: null,
                    onUnconfirmedToolResults: warning
                }
            )
        )
        if (error instanceof GraphRecursionError) await expect(consumeStream(stream)).rejects.toThrow('limit reached')
        else await expect(consumeStream(stream)).rejects.toBe(error)
        expect(graph.streamEvents).toHaveBeenCalledTimes(1)
        expect(graph.updateState).not.toHaveBeenCalled()
        return warning
    }
    it.each([new GraphRecursionError('limit'), new Error('provider unavailable')])(
        'preserves the failure and flags only unconfirmed calls %#',
        async (error) => {
            const warning = await fail(error, pending)
            expect(warning).toHaveBeenCalledTimes(1)
            expect(warning).toHaveBeenCalledWith('unconfirmed tools')
        }
    )
    it.each([
        new ExecutionCancelledError('execution-1', 'cancelled'),
        new NodeInterrupt('pause'),
        new AgentInvocationAuthorizationError(new Error('forbidden'))
    ])('leaves execution control and authorization untouched %#', async (error) => {
        expect(await fail(error, pending)).not.toHaveBeenCalled()
    })
    it('ignores answered, superseded and interrupted blocks', async () => {
        expect(
            await fail(new Error('failed'), [...pending, new ToolMessage({ tool_call_id: 'last', content: 'ok' })])
        ).not.toHaveBeenCalled()
        expect(await fail(new Error('failed'), [...pending, new HumanMessage('new input')])).not.toHaveBeenCalled()
        expect(await fail(new Error('failed'), pending, true)).not.toHaveBeenCalled()
    })
})
