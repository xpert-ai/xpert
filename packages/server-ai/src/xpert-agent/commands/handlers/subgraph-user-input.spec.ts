import { createInputGraphFixture, config, input } from './subgraph-input.test-fixture'
import { AIMessage } from '@langchain/core/messages'
import { BaseCallbackHandler } from '@langchain/core/callbacks/base'
import { Command } from '@langchain/langgraph'
import type { RequestUserInputForm, RequestUserInputResult, RequestUserInputQuestions } from '@xpert-ai/chatkit-types'
import { RequestUserInputMiddleware } from '../../../xpert-middleware/request-user-input/request-user-input.middleware'
import { REQUEST_USER_INPUT_MIDDLEWARE_NAME } from '../../../xpert-middleware/request-user-input/constants'
import { userInputDefinition } from '../../../xpert-middleware/request-user-input/user-input-definition'

function planInput(text: string) {
    return { ...input(text), human: { input: text, planMode: true } }
}

describe('configured user-input middleware in the compiled Agent graph', () => {
    afterEach(() => jest.restoreAllMocks())

    it.each([false, true])(
        'only the configured middleware supplies Plan Mode instructions (enabled=%s)',
        async (enabled) => {
            const strategy = new RequestUserInputMiddleware()
            const create = jest.spyOn(strategy, 'createMiddleware')
            const fixture = createInputGraphFixture({
                middlewareStrategy: strategy,
                middlewareConnected: enabled
            })
            const graph = await fixture.compile()
            await graph.invoke(planInput('hi'), config)
            const system = fixture.requests[0].find((message) => message.getType() === 'system')?.content
            if (enabled) {
                expect(create).toHaveBeenCalledTimes(1)
                const context = create.mock.calls[0][1]
                expect(context.node.provider).toBe(REQUEST_USER_INPUT_MIDDLEWARE_NAME)
                expect(context).not.toHaveProperty('planMode')
                expect(context).not.toHaveProperty('agentOptions')
                const { description, parameters } = userInputDefinition
                expect(fixture.bindTools.mock.calls[0][0]).toEqual([
                    expect.objectContaining({ name: 'request_user_input', description, schema: parameters }),
                    expect.objectContaining({ name: 'confirm_plan' })
                ])
                expect(system).toContain('confirm_plan')
                expect(system).toContain('schemaVersion 1')
            } else {
                expect(create).not.toHaveBeenCalled()
                expect(fixture.bindTools).not.toHaveBeenCalled()
                expect(system).not.toContain('Plan Mode')
                expect(system).not.toContain('implement_plan')
            }
        }
    )

    it('binds only the current protocol when one compiled graph switches modes', async () => {
        const strategy = new RequestUserInputMiddleware()
        const create = jest.spyOn(strategy, 'createMiddleware')
        const fixture = createInputGraphFixture({ middlewareStrategy: strategy })
        const graph = await fixture.compile()
        for (const planMode of [false, true, false]) {
            await graph.invoke({ ...input('hi'), human: { input: 'hi', planMode } }, config)
            const { description, parameters } = userInputDefinition
            expect(fixture.bindTools).toHaveBeenLastCalledWith(
                [
                    expect.objectContaining({ name: 'request_user_input', description, schema: parameters }),
                    ...(planMode ? [expect.objectContaining({ name: 'confirm_plan' })] : [])
                ],
                {}
            )
        }
        expect(create).toHaveBeenCalledTimes(1)
        expect(fixture.bindTools).toHaveBeenCalledTimes(3)
    })

    it.each(['submitted', 'cancelled'] as const)('resumes Plan Mode questions with a %s result', async (status) => {
        const fixture = createInputGraphFixture({
            middlewareStrategy: new RequestUserInputMiddleware()
        })
        const args: RequestUserInputQuestions = {
            schemaVersion: 1,
            mode: 'blocking',
            purpose: 'clarification',
            questions: [
                {
                    id: 'scope',
                    header: 'Scope',
                    question: 'Which scope?',
                    options: [
                        { label: 'Primary', description: 'Primary Agent only' },
                        { label: 'All', description: 'Every Agent' }
                    ]
                }
            ]
        }
        const call = { id: 'plan-question-1', name: 'request_user_input', args }
        fixture.model.mockImplementation(async (messages) => {
            if (messages.at(-1)?.getType() === 'tool') return new AIMessage('Planning continued')
            return new AIMessage({ content: '', tool_calls: [call] })
        })
        const graph = await fixture.compile({ inputMessageId: 'task-plan-1' })
        await graph.invoke(planInput('Clarify the plan scope'), config)
        expect(
            (await graph.getState(config)).tasks.flatMap((task) => task.interrupts).map((item) => item.value)
        ).toContainEqual({ clientToolCalls: [call] })
        const content: RequestUserInputResult = {
            type: 'request_user_input_result',
            requestId: call.id,
            status,
            purpose: 'clarification',
            answers:
                status === 'submitted'
                    ? [{ id: 'scope', question: 'Which scope?', type: 'option', value: 'Primary' }]
                    : []
        }
        await graph.invoke(new Command({ resume: { toolMessages: [{ tool_call_id: call.id, content }] } }), config)
        const toolResult = fixture.requests[1].find((message) => message.getType() === 'tool')
        expect(typeof toolResult?.content).toBe('string')
        if (typeof toolResult?.content !== 'string') throw new Error('Missing Plan Mode result')
        expect(JSON.parse(toolResult.content)).toMatchObject(content)
        expect(fixture.model).toHaveBeenCalledTimes(2)
        expect(fixture.bindTools.mock.calls.map(([tools]) => tools[0])).toEqual([
            expect.objectContaining({ schema: userInputDefinition.parameters }),
            expect.objectContaining({ schema: userInputDefinition.parameters })
        ])
        expect((await graph.getState(config)).next).toEqual([])
    })

    it('returns validated form input to the primary Agent and continues the same task', async () => {
        const fixture = createInputGraphFixture({
            middlewareStrategy: new RequestUserInputMiddleware()
        })
        const form: RequestUserInputForm = {
            schemaVersion: 1,
            mode: 'blocking',
            purpose: 'clarification',
            title: 'Scope',
            fields: [{ id: 'scope', type: 'text', label: 'Scope', required: true }]
        }
        const call = { id: 'question-1', name: 'request_user_input', args: form }
        fixture.model.mockImplementation(async (messages) => {
            if (messages.at(-1)?.getType() === 'tool') return new AIMessage('Completed using the answer')
            return new AIMessage({ content: '', tool_calls: [call] })
        })
        const graph = await fixture.compile({ inputMessageId: 'task-1' })
        const start = jest.fn()
        const end = jest.fn()
        const callbacks = BaseCallbackHandler.fromMethods({ handleToolStart: start, handleToolEnd: end })
        callbacks.awaitHandlers = true
        const traced = { ...config, callbacks: [callbacks] }
        await graph.invoke(input('Collect scope and continue'), traced)
        expect(start).not.toHaveBeenCalled()
        expect(end).not.toHaveBeenCalled()
        const saved = await graph.getState(config)
        expect(saved.tasks.flatMap((task) => task.interrupts).map((item) => item.value)).toContainEqual({
            clientToolCalls: [call]
        })
        expect(fixture.model).toHaveBeenCalledTimes(1)
        await graph.invoke(
            new Command({
                resume: {
                    toolMessages: [
                        {
                            tool_call_id: call.id,
                            content: {
                                type: 'request_user_input_result',
                                requestId: call.id,
                                status: 'submitted',
                                values: { scope: 'primary' }
                            }
                        }
                    ]
                }
            }),
            traced
        )
        expect(start).toHaveBeenCalledTimes(1)
        expect(end).toHaveBeenCalledTimes(1)
        expect(start.mock.calls[0][5]).toMatchObject({ tool_call_id: call.id })
        expect(end.mock.calls[0][0]).toMatchObject({ tool_call_id: call.id, name: call.name, status: 'success' })
        const toolResult = fixture.requests[1].find((message) => message.getType() === 'tool')
        expect(typeof toolResult?.content).toBe('string')
        if (typeof toolResult?.content !== 'string') throw new Error('Missing form result')
        expect(JSON.parse(toolResult.content)).toMatchObject({ purpose: 'clarification', values: { scope: 'primary' } })
        expect(fixture.model).toHaveBeenCalledTimes(2)
        expect((await graph.getState(config)).next).toEqual([])
    })
})
