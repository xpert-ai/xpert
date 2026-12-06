import { createInvokeHarness, createGraph, createCompiledGraph, consumeStream } from './invoke.test-fixture'
import { Subscriber } from 'rxjs'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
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
