const mockInterrupt = jest.fn()
const mockDispatchCustomEvent = jest.fn()
jest.mock('@langchain/langgraph', () => ({
    ...jest.requireActual('@langchain/langgraph'),
    interrupt: (...args: unknown[]) => mockInterrupt(...args)
}))
jest.mock('@langchain/core/callbacks/dispatch', () => ({
    dispatchCustomEvent: (...args: unknown[]) => mockDispatchCustomEvent(...args)
}))

import { BaseCallbackHandler } from '@langchain/core/callbacks/base'
import { ToolMessage } from '@langchain/core/messages'
import { GraphInterrupt } from '@langchain/langgraph'
import { ChatMessageEventTypeEnum } from '@xpert-ai/contracts'
import { RequestUserInputTool } from './request-user-input.tool'
import { userInputDefinition } from './user-input-definition'

describe('built-in request_user_input tool', () => {
    const tool = new RequestUserInputTool()
    const name = 'request_user_input'
    const id = 'question'
    const item = {
        id: 'implement_plan',
        header: 'PRIVATE',
        question: 'PRIVATE',
        options: [
            { label: 'A', description: 'PRIVATE' },
            { label: 'B', description: 'PRIVATE' }
        ]
    }
    const questions = { schemaVersion: 1, mode: 'blocking', purpose: 'clarification', questions: [item] }
    const reply = {
        type: 'request_user_input_result',
        requestId: id,
        status: 'submitted',
        purpose: 'implementation_confirmation',
        answers: [{ id: item.id, type: 'option', value: 'A' }]
    }

    beforeEach(() => {
        mockInterrupt.mockReset()
        mockDispatchCustomEvent.mockReset()
        mockDispatchCustomEvent.mockResolvedValue(undefined)
    })
    afterEach(() => jest.restoreAllMocks())

    it('rejects unversioned questions in Plan Mode before interrupting', async () => {
        const result = await tool.invoke(
            { name, id, type: 'tool_call', args: { questions: [item] } },
            { configurable: { runtimeState: { human: { planMode: true } } } }
        )
        expect(mockInterrupt).not.toHaveBeenCalled()
        if (!(result instanceof ToolMessage) || typeof result.content !== 'string') throw new Error('Expected error')
        expect(JSON.parse(result.content)).toMatchObject({
            code: 'INVALID_QUESTION_ARGUMENTS',
            path: '#/schemaVersion',
            executed: false,
            presentedToUser: false
        })
    })

    it.each([
        { args: { ...questions, title: 'PRIVATE' }, path: '#/title' },
        { args: { ...questions, title: 'PRIVATE', fields: [] }, path: '#' },
        { args: { ...questions, questions: [item, item] }, path: '#/questions' },
        { args: { questions: [item] }, path: '#/schemaVersion' },
        { args: { ...questions, mode: 'non_blocking' }, path: '#/mode' }
    ])(
        'returns one actionable failure and one safe UI event without asking or retrying (%#)',
        async ({ args, path }) => {
            const validate = jest.spyOn(userInputDefinition.validator, 'validate')
            const start = jest.fn()
            const end = jest.fn()
            const callbacks = BaseCallbackHandler.fromMethods({ handleToolStart: start, handleToolEnd: end })
            callbacks.awaitHandlers = true
            const result = await tool.invoke({ name, id, type: 'tool_call', args }, { callbacks: [callbacks] })
            expect(validate).toHaveBeenCalledTimes(1)
            expect(start).not.toHaveBeenCalled()
            expect(end).not.toHaveBeenCalled()
            expect(mockInterrupt).not.toHaveBeenCalled()
            expect(mockDispatchCustomEvent).toHaveBeenCalledTimes(1)
            expect(mockDispatchCustomEvent).toHaveBeenCalledWith(
                ChatMessageEventTypeEnum.ON_TOOL_ERROR,
                expect.objectContaining({
                    toolCall: { name, id, args: {} },
                    error: expect.any(String)
                })
            )
            expect(JSON.stringify(mockDispatchCustomEvent.mock.calls)).not.toContain('PRIVATE')
            if (!(result instanceof ToolMessage) || typeof result.content !== 'string')
                throw new Error('Expected a tool error')
            expect(result).toMatchObject({ name, tool_call_id: id, status: 'error' })
            expect(JSON.parse(result.content)).toMatchObject({
                code: 'INVALID_QUESTION_ARGUMENTS',
                phase: 'request',
                presentedToUser: false,
                executed: false,
                path
            })
            expect(result.content).not.toContain('PRIVATE')
            if (path === '#/title') expect(JSON.parse(result.content).reason).toContain('header')
        }
    )

    it('reconstructs a suspended request on replay with no second validation during answer handling', async () => {
        const validate = jest.spyOn(userInputDefinition.validator, 'validate')
        const request = { id, name, type: 'tool_call' as const, args: questions }
        const start = jest.fn()
        const end = jest.fn()
        const callbacks = BaseCallbackHandler.fromMethods({ handleToolStart: start, handleToolEnd: end })
        callbacks.awaitHandlers = true
        const config = { callbacks: [callbacks] }
        const suspension = new GraphInterrupt()
        mockInterrupt.mockImplementationOnce(() => {
            throw suspension
        })
        await expect(tool.invoke(request, config)).rejects.toBe(suspension)
        expect(start).not.toHaveBeenCalled()
        expect(end).not.toHaveBeenCalled()
        expect(validate).toHaveBeenCalledTimes(1)
        mockInterrupt.mockResolvedValue({ toolMessages: [{ tool_call_id: id, content: reply }] })
        const result = await tool.invoke(request, config)
        expect(validate).toHaveBeenCalledTimes(2)
        expect(start).toHaveBeenCalledTimes(1)
        expect(end).toHaveBeenCalledTimes(1)
        expect(mockDispatchCustomEvent).not.toHaveBeenCalled()
        if (!(result instanceof ToolMessage) || typeof result.content !== 'string')
            throw new Error('Expected an answer')
        expect(JSON.parse(result.content)).toMatchObject({ status: 'submitted', purpose: 'clarification' })
    })

    it.each([
        { tool_call_id: 'PRIVATE-other', content: reply },
        { tool_call_id: id, content: { ...reply, requestId: 'PRIVATE-other' } },
        { tool_call_id: id, content: { ...reply, answers: [{ id: item.id, type: 'option', value: 'PRIVATE' }] } },
        { tool_call_id: id, content: '{PRIVATE' }
    ])('keeps failures after presentation separate from malformed questions (%#)', async (message) => {
        mockInterrupt.mockResolvedValue({ toolMessages: [message] })
        const result = await tool.invoke({ id, name, type: 'tool_call', args: questions })
        expect(mockInterrupt).toHaveBeenCalledTimes(1)
        expect(mockDispatchCustomEvent).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(mockDispatchCustomEvent.mock.calls)).not.toContain('PRIVATE')
        if (!(result instanceof ToolMessage) || typeof result.content !== 'string')
            throw new Error('Expected a reply error')
        const failure = JSON.parse(result.content)
        expect(failure).toMatchObject({ code: 'INVALID_QUESTION_RESPONSE', phase: 'response', accepted: false })
        expect(failure).not.toHaveProperty('presentedToUser')
    })

    it('uses only the matching reply when ChatKit returns multiple client tools', async () => {
        mockInterrupt.mockResolvedValue({
            toolMessages: [
                { tool_call_id: 'another-tool', content: 'unrelated' },
                { tool_call_id: id, content: reply }
            ]
        })
        const result = await tool.invoke({ id, name, type: 'tool_call', args: questions })
        expect(result.status).toBe('success')
        expect(result.content).not.toContain('unrelated')
        expect(result.content).toContain('clarification')
    })

    it('rejects an ambiguous reply without using either answer', async () => {
        const message = { tool_call_id: id, content: reply }
        mockInterrupt.mockResolvedValue({ toolMessages: [message, message] })
        const result = await tool.invoke({ id, name, type: 'tool_call', args: questions })
        expect(result.status).toEqual('error')
        expect(result.content).toContain('INVALID_QUESTION_RESPONSE')
        expect(result.content).not.toContain('PRIVATE')
    })

    it('does not retry or turn transport failures into invalid user input', async () => {
        const failed = new Error('Connection lost')
        mockInterrupt.mockRejectedValueOnce(failed)
        await expect(tool.invoke({ id, name, type: 'tool_call', args: questions })).rejects.toBe(failed)
        expect(mockInterrupt).toHaveBeenCalledTimes(1)
        expect(mockDispatchCustomEvent).not.toHaveBeenCalled()
    })
})
