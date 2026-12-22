import { config, createInputGraphFixture, input } from './subgraph-input.test-fixture'
import { AIMessage, ToolMessage } from '@langchain/core/messages'
import { Command } from '@langchain/langgraph'
import { ChatMessageEventTypeEnum } from '@xpert-ai/contracts'
import { Logger } from '@nestjs/common'
import { Subscriber } from 'rxjs'
import { RequestUserInputMiddleware } from '../../../xpert-middleware/request-user-input/request-user-input.middleware'
import { createMapStreamEvents } from '../../agent'

describe('correctable questions in a compiled Agent graph', () => {
    it('emits one sanitized failure, supplies the model with the right field and lets the model finish', async () => {
        const fixture = createInputGraphFixture({
            middlewareStrategy: new RequestUserInputMiddleware()
        })
        const call = {
            id: 'bad-title',
            name: 'request_user_input',
            args: {
                schemaVersion: 1,
                mode: 'blocking',
                purpose: 'clarification',
                title: 'PRIVATE TITLE',
                questions: [
                    {
                        id: 'scope',
                        header: 'PRIVATE',
                        question: 'PRIVATE',
                        options: [
                            { label: 'A', description: 'PRIVATE' },
                            { label: 'B', description: 'PRIVATE' }
                        ]
                    }
                ]
            }
        }
        fixture.model
            .mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [call] }))
            .mockResolvedValue(new AIMessage('I can explain the limitation.'))
        const graph = await fixture.compile()
        const next = jest.fn()
        const map = createMapStreamEvents(
            new Logger(),
            new Subscriber({ next, error: jest.fn(), complete: jest.fn() }),
            {
                unmutes: [],
                language: 'en-US'
            }
        )
        for await (const event of graph.streamEvents(input('Clarify the scope'), { ...config, version: 'v2' })) {
            if (event.event === 'on_custom_event' && event.name === ChatMessageEventTypeEnum.ON_TOOL_ERROR)
                await map(event)
        }
        expect(next).toHaveBeenCalledTimes(1)
        const display = next.mock.calls[0][0].data.data.data
        expect(display).toMatchObject({ title: 'Ask for user input', status: 'fail' })
        expect(JSON.stringify(display)).not.toContain('PRIVATE')
        expect(fixture.model).toHaveBeenCalledTimes(2)
        const messages = fixture.requests[1].filter((msg) => msg.getType() === 'tool')
        expect(messages).toHaveLength(1)
        const failure = messages[0]
        if (!(failure instanceof ToolMessage) || typeof failure.content !== 'string')
            throw new Error('Expected a tool message')
        expect(failure.tool_call_id).toBe(call.id)
        expect(failure.status).toBe('error')
        expect(JSON.parse(failure.content)).toMatchObject({
            code: 'INVALID_QUESTION_ARGUMENTS',
            path: '#/title',
            presentedToUser: false,
            executed: false
        })
        expect((await graph.getState(config)).next).toEqual([])
    })

    it('allows the model to correct its own arguments and resumes only the corrected question', async () => {
        const fixture = createInputGraphFixture({ middlewareStrategy: new RequestUserInputMiddleware() })
        const args = {
            schemaVersion: 1,
            mode: 'blocking',
            purpose: 'clarification',
            questions: [
                {
                    id: 'scope',
                    header: 'Scope',
                    question: 'Which scope?',
                    options: [
                        { label: 'A', description: '' },
                        { label: 'B', description: '' }
                    ]
                }
            ]
        }
        const corrected = { id: 'corrected', name: 'request_user_input', args }
        const invalid = { ...corrected, id: 'invalid', args: { ...args, title: 'Not permitted' } }
        fixture.model.mockImplementation(async (messages) => {
            const last = messages.at(-1)
            if (!(last instanceof ToolMessage)) return new AIMessage({ content: '', tool_calls: [invalid] })
            if (
                last.status === 'error' &&
                typeof last.content === 'string' &&
                JSON.parse(last.content).path === '#/title'
            )
                return new AIMessage({ content: '', tool_calls: [corrected] })
            return new AIMessage('Done')
        })
        const graph = await fixture.compile()
        await graph.invoke(input('Which scope?'), config)
        expect(fixture.model).toHaveBeenCalledTimes(2)
        const waiting = await graph.getState(config)
        expect(waiting.tasks.flatMap((task) => task.interrupts).map((item) => item.value)).toEqual([
            { clientToolCalls: [corrected] }
        ])
        await graph.invoke(
            new Command({
                resume: {
                    toolMessages: [
                        {
                            tool_call_id: corrected.id,
                            content: {
                                type: 'request_user_input_result',
                                requestId: corrected.id,
                                status: 'submitted',
                                answers: [{ id: 'scope', type: 'option', value: 'A' }]
                            }
                        }
                    ]
                }
            }),
            config
        )
        expect(fixture.model).toHaveBeenCalledTimes(3)
        const answer = fixture.requests[2].at(-1)
        expect(answer).toMatchObject({ tool_call_id: corrected.id, status: 'success' })
        expect((await graph.getState(config)).next).toEqual([])
    })
})
