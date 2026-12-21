import { AIMessage, ToolMessage } from '@langchain/core/messages'
import { tool } from '@langchain/core/tools'
import { Command, END, interrupt, MemorySaver, MessagesAnnotation, START, StateGraph } from '@langchain/langgraph'
import { ChatMessageEventTypeEnum, channelName } from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { platformFailure } from '../../../plugin-resource/app-platform/platform-error'
import { ToolNode } from './tool_node'
import { createAgentToolInput } from './agent-tool-input'

describe('ToolNode', () => {
    it('stops instead of asking the model to retry when account storage is full', async () => {
        const invoke = jest.fn(async () => {
            throw platformFailure('application_storage_limit', 413)
        })
        const node = new ToolNode([tool(invoke, { name: 'save', schema: z.object({}) })], { toolName: 'Save' })
        await expect(
            node.invoke({
                messages: [
                    new AIMessage({
                        content: '',
                        tool_calls: [{ name: 'save', args: {}, id: 'save-1', type: 'tool_call' }]
                    })
                ]
            })
        ).rejects.toThrow('APP_PLATFORM_FAILURE:application_storage_limit')
        expect(invoke).toHaveBeenCalledTimes(1)
    })
    it.each([undefined, () => null, () => [], () => [{ id: 'other', state: {} }]])(
        'fails before middleware when referenced state is unavailable',
        async (read) => {
            const wrapToolCall = jest.fn(async () => new ToolMessage({ content: 'updated', tool_call_id: 'call-1' }))
            const projectTool = tool(async () => 'updated', { name: 'project_update', schema: z.object({}) })
            const node = new ToolNode([projectTool], { toolName: 'Project', wrapToolCall })
            const input = createAgentToolInput({ name: 'project_update', id: 'call-1', args: {} }, 'snapshot-1')

            await expect(node.invoke(input, { configurable: { __pregel_read: read } })).rejects.toThrow()
            expect(wrapToolCall).not.toHaveBeenCalled()
        }
    )

    it('runs a targeted tool call even when a synthetic HITL tool message trails the assistant message', async () => {
        const invoke = jest.fn().mockResolvedValue('removed')
        const node = new ToolNode(
            [
                {
                    name: 'deleteSkill',
                    invoke
                } as any
            ],
            {
                caller: 'agent-1',
                toolName: 'Skills'
            }
        )
        const aiMessage = new AIMessage({
            content: '',
            tool_calls: [
                {
                    type: 'tool_call',
                    id: 'call-rejected',
                    name: 'deleteSkill',
                    args: {
                        skillName: 'keep-skill'
                    }
                },
                {
                    type: 'tool_call',
                    id: 'call-approved',
                    name: 'deleteSkill',
                    args: {
                        skillName: 'remove-skill'
                    }
                }
            ]
        })
        const rejection = new ToolMessage({
            content: 'keep this one',
            name: 'deleteSkill',
            tool_call_id: 'call-rejected'
        })

        const result = await node.invoke({
            messages: [aiMessage, rejection],
            [channelName('agent-1')]: {
                messages: [aiMessage, rejection]
            },
            toolCall: {
                type: 'tool_call',
                id: 'call-approved',
                name: 'deleteSkill',
                args: {
                    skillName: 'remove-skill'
                }
            }
        })

        expect(invoke).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'call-approved',
                args: {
                    skillName: 'remove-skill'
                }
            }),
            expect.any(Object)
        )
        expect(result[channelName('agent-1')].messages[0]).toEqual(
            expect.objectContaining({
                tool_call_id: 'call-approved',
                content: 'removed'
            })
        )
    })
})

describe('ToolNode final events', () => {
    const options = { name: 'lookup', description: 'Read a record', schema: z.object({}) }
    const input = (...ids: string[]) => ({
        messages: [new AIMessage({ content: '', tool_calls: ids.map((id) => ({ id, name: 'lookup', args: {} })) })]
    })
    const build = (node: ToolNode) =>
        new StateGraph(MessagesAnnotation)
            .addNode('execute', (state, config) => node.invoke(state, config))
            .addEdge(START, 'execute')
            .addEdge('execute', END)
            .compile({ checkpointer: new MemorySaver() })
    const config = { version: 'v2' as const, configurable: { thread_id: 'test' } }
    async function observe(graph: ReturnType<typeof build>, request: ReturnType<typeof input> | Command) {
        const attempts: string[] = []
        const results: ToolMessage[] = []
        const errors: string[] = []
        for await (const event of graph.streamEvents(request, config)) {
            if (event.event === 'on_tool_start' && event.metadata?.toolNodeAttempt === event.run_id)
                attempts.push(event.run_id)
            if (event.event !== 'on_custom_event') continue
            if (event.name === ChatMessageEventTypeEnum.ON_TOOL_ERROR) {
                const error = z.object({ toolCall: z.object({ id: z.string() }) }).parse(event.data)
                errors.push(error.toolCall.id)
            }
            if (event.name !== ChatMessageEventTypeEnum.ON_TOOL_END) continue
            const { id, attemptId } = z.object({ id: z.string(), attemptId: z.string() }).parse(event.data)
            expect(attempts).toContain(attemptId)
            expect(event.data.output.tool_call_id).toBe(id)
            results.push(event.data.output)
        }
        return { attempts, results, errors }
    }

    it.each(['submitted', 'cancelled'])('keeps one logical call across interruption and %s', async (decision) => {
        let approved = false
        const read = jest.fn(() => 'final')
        const query = tool(async () => (approved ? read() : 'waiting'), options)
        const graph = build(
            new ToolNode([query], {
                toolName: 'Lookup',
                wrapToolCall: async (request, next) => {
                    await next(request)
                    const answer = interrupt({ id: request.toolCall.id })
                    if (answer !== 'submitted')
                        return new ToolMessage({ content: 'cancelled', tool_call_id: request.toolCall.id })
                    approved = true
                    return next(request)
                }
            })
        )
        const first = await observe(graph, input('original'))
        expect(first.attempts).toHaveLength(1)
        expect(first.results).toEqual([])
        expect(first.errors).toEqual([])
        expect(read).not.toHaveBeenCalled()
        const resumed = await observe(graph, new Command({ resume: decision }))
        expect(resumed.results).toMatchObject([
            { tool_call_id: 'original', content: decision === 'submitted' ? 'final' : 'cancelled' }
        ])
        expect(read).toHaveBeenCalledTimes(decision === 'submitted' ? 1 : 0)
    })

    it('correlates parallel calls by attempt, publishing only their final messages from a Command', async () => {
        const graph = build(
            new ToolNode([tool(async () => 'intermediate', options)], {
                toolName: 'Lookup',
                wrapToolCall: async (request, next) => {
                    await next(request)
                    const id = request.toolCall.id
                    const messages = [new ToolMessage({ content: id, tool_call_id: id }), new AIMessage('unrelated')]
                    return new Command({ update: { messages, privateState: 'hidden' } })
                }
            })
        )
        const { attempts, results } = await observe(graph, input('one', 'two'))
        expect(new Set(attempts).size).toBe(2)
        expect(results.map((message) => message.content).sort()).toEqual(['one', 'two'])
    })

    it('publishes a handled error even when the underlying tool has no end event', async () => {
        const unavailable = tool(async () => {
            throw new Error('data unavailable')
        }, options)
        const graph = build(
            new ToolNode([unavailable], {
                toolName: 'Lookup',
                wrapToolCall: async (request, next) => {
                    try {
                        return await next(request)
                    } catch (err) {
                        if (!(err instanceof Error) || err.message !== 'data unavailable') throw err
                        return new ToolMessage({
                            tool_call_id: request.toolCall.id,
                            content: err.message,
                            status: 'error'
                        })
                    }
                }
            })
        )
        const { results, errors } = await observe(graph, input('recovered'))
        expect(results).toMatchObject([{ tool_call_id: 'recovered', content: 'data unavailable', status: 'error' }])
        expect(errors).toEqual([])
    })

    it('does not synthesize completion if a client middleware handles its own events', async () => {
        const graph = build(
            new ToolNode([tool(async () => 'unused', options)], {
                toolName: 'Lookup',
                wrapToolCall: () => new ToolMessage({ content: 'client', tool_call_id: 'client' })
            })
        )
        expect(await observe(graph, input('client'))).toEqual({ attempts: [], results: [], errors: [] })
    })

    it('keeps the normal error path if middleware fails after invoke', async () => {
        const graph = build(
            new ToolNode([tool(async () => 'intermediate', options)], {
                toolName: 'Lookup',
                wrapToolCall: async (request, next) => {
                    await next(request)
                    throw new Error('validation failed')
                }
            })
        )
        const { results, errors } = await observe(graph, input('failed'))
        expect(results).toEqual([])
        expect(errors).toEqual(['failed'])
    })
})
