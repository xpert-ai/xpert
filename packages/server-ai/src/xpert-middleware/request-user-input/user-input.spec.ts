import type { ToolCall } from '@langchain/core/messages/tool'
import type { ClientToolMessageInput, RequestUserInputForm, RequestUserInputQuestions } from '@xpert-ai/chatkit-types'
import type { IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { REQUEST_USER_INPUT_SCHEMA } from './user-input-definition'
import { resolveUserInputMessage as resolveReply } from './user-input-response'
import { parseUserInput } from './user-input-request'
import Ajv from 'ajv'
import { Annotation, Command, END, MemorySaver, START, StateGraph } from '@langchain/langgraph'
import { AIMessage, SystemMessage, ToolMessage } from '@langchain/core/messages'
import type { ModelRequest } from '@xpert-ai/plugin-sdk'
import { FakeStreamingChatModel } from '../../shared/agent/fake-streaming-chat-model'
import { RequestUserInputMiddleware } from './request-user-input.middleware'

function formContext(): IAgentMiddlewareContext {
    return {
        tenantId: 'tenant-1',
        userId: 'user-1',
        tools: new Map(),
        runtime: { createModelClient: jest.fn(), wrapWorkflowNodeExecution: jest.fn() },
        node: {
            id: 'input',
            key: 'input',
            type: WorkflowNodeTypeEnum.MIDDLEWARE,
            provider: 'RequestUserInputMiddleware'
        }
    }
}

const form: RequestUserInputForm = {
    schemaVersion: 1,
    mode: 'blocking',
    purpose: 'clarification',
    title: 'Sales scope',
    fields: [
        { id: 'implement_plan', type: 'boolean', label: 'Include refunds?', required: true },
        { id: 'minimum', type: 'number', label: 'Minimum', min: 0, required: true }
    ]
}
const call: ToolCall = { id: 'call-1', name: 'request_user_input', args: form }
const questions: RequestUserInputQuestions = {
    schemaVersion: 1,
    mode: 'blocking',
    purpose: 'clarification',
    questions: [
        {
            id: 'implement_plan',
            header: 'Scope',
            question: '**Which scope?** Use `current_month` or all history.',
            options: [
                { label: 'This month', description: '' },
                { label: 'All history', description: '' }
            ]
        }
    ]
}
const questionCall: ToolCall = { ...call, args: questions }
const optionAnswer = { id: 'implement_plan', type: 'option', value: 'This month' }
function resolveUserInputMessage(message: ClientToolMessageInput, original: ToolCall) {
    const result = parseUserInput(original.args)
    if (!result.request) throw new Error('Invalid test fixture')
    return resolveReply(message, original.id, result.request)
}
function response(overrides: object = {}): ClientToolMessageInput {
    return {
        content: {
            type: 'request_user_input_result',
            requestId: 'call-1',
            status: 'submitted',
            values: { implement_plan: false, minimum: 0 },
            ...overrides
        }
    }
}

describe('runtime user input', () => {
    it('accepts versioned questions and forms and rejects unversioned questions', () => {
        const validate = new Ajv({ strict: false }).compile(REQUEST_USER_INPUT_SCHEMA)
        expect(validate(form)).toBe(true)
        expect(validate(questions)).toBe(true)
        expect(validate({ questions: questions.questions })).toBe(false)
        expect(validate({ ...questions, questions: [{ ...questions.questions[0], id: 'legacy-id' }] })).toBe(false)
        expect(validate({ ...questions, fields: form.fields })).toBe(false)
        expect(validate({ ...questions, purpose: 'implementation_confirmation' })).toBe(false)
    })
    it.each([optionAnswer, { id: 'implement_plan', type: 'other', value: 'Last quarter\nOnly completed orders' }])(
        'accepts ordinary question answers without granting Plan approval: %j',
        (answer) => {
            expect(
                resolveUserInputMessage(
                    response({ answers: [answer], purpose: 'implementation_confirmation' }),
                    questionCall
                )
            ).toMatchObject({
                content: {
                    schemaVersion: 1,
                    purpose: 'clarification',
                    answers: [{ ...answer, question: questions.questions[0].question }]
                }
            })
        }
    )

    it.each([
        { answers: [] },
        { answers: [optionAnswer, optionAnswer] },
        { answers: [{ ...optionAnswer, id: 'unknown' }] },
        { answers: [{ ...optionAnswer, value: 'invented option' }] },
        { answers: [{ ...optionAnswer, type: 'other', value: '  ' }] },
        { answers: [optionAnswer], requestId: 'stale-call' }
    ])('rejects invalid ordinary question responses: %j', (override) => {
        expect(resolveUserInputMessage(response(override), questionCall)).toBeUndefined()
    })
    it.each([
        { questions: questions.questions },
        { ...questions, purpose: 'implementation_confirmation' },
        { ...questions, purpose: 'plan_clarification' },
        { ...questions, mode: 'non_blocking' },
        { ...questions, questions: [...questions.questions, ...questions.questions] },
        { ...form, questions: questions.questions },
        { ...questions, questions: [{ ...questions.questions[0], options: [] }] }
    ])('rejects arguments outside the clarification protocol: %j', (args) => {
        expect(parseUserInput(args).issue).toBeDefined()
    })

    it('selects prompts from runtime state without re-registering or replacing the tool', async () => {
        const middleware = await new RequestUserInputMiddleware().createMiddleware({}, formContext())
        const registeredTool = middleware.tools![0]
        const request: ModelRequest = {
            model: new FakeStreamingChatModel({}),
            messages: [],
            tools: middleware.tools!,
            systemMessage: new SystemMessage('base'),
            state: { messages: [], human: { planMode: false } },
            runtime: {}
        }
        const handler = jest.fn(async (_request: ModelRequest) => new AIMessage('done'))
        await middleware.wrapModelCall!(request, handler)
        await middleware.wrapModelCall!({ ...request, state: { messages: [], human: { planMode: true } } }, handler)
        await middleware.wrapModelCall!(request, handler)
        expect(handler.mock.calls[0][0].systemMessage.content).toContain('schemaVersion 1')
        expect(handler.mock.calls[0][0].systemMessage.content).toContain('Prefer a task tool')
        expect(handler.mock.calls[0][0].systemMessage.content).toContain('permission-scoped resource list')
        expect(handler.mock.calls[1][0].systemMessage.content).not.toContain('Prefer a task tool')
        expect(handler.mock.calls[1][0].systemMessage.content).toContain('confirm_plan')
        expect(handler.mock.calls[1][0].systemMessage.content).toContain('schemaVersion 1')
        expect(handler.mock.calls[2][0].systemMessage.content).toContain('schemaVersion 1')
        expect(handler.mock.calls[2][0].systemMessage.content).not.toContain('confirm_plan')
        expect(handler.mock.calls.every(([request]) => request.tools[0] === registeredTool)).toBe(true)
        expect(middleware.wrapToolCall).toBeUndefined()
    })

    it('validates typed answers and derives clarification purpose from the server request', () => {
        expect(resolveUserInputMessage(response({ purpose: 'implementation_confirmation' }), call)).toMatchObject({
            tool_call_id: 'call-1',
            content: { purpose: 'clarification', values: { implement_plan: false, minimum: 0 }, form }
        })
    })
    it.each([
        { values: { minimum: 0 } },
        { values: { implement_plan: 'false', minimum: 0 } },
        { requestId: 'different-call' },
        { status: 'approved' },
        { values: { implement_plan: false, minimum: -1 } },
        { values: { implement_plan: false, minimum: 0, secret: 'unknown' } }
    ])('rejects forged or invalid responses %j', (override) => {
        expect(resolveUserInputMessage(response(override), call)).toBeUndefined()
    })
    it('returns explicit cancellation without any supplied answers', () => {
        const result = resolveUserInputMessage(response({ status: 'cancelled' }), call)
        expect(result).toMatchObject({ content: { status: 'cancelled', purpose: 'clarification', answers: [] } })
        expect(result).not.toHaveProperty('content.values')
    })
    it.each([
        { status: 'submitted', toolCall: call, payload: response() },
        { status: 'cancelled', toolCall: call, payload: response({ status: 'cancelled' }) },
        { status: 'submitted', toolCall: questionCall, payload: response({ answers: [optionAnswer] }) },
        {
            status: 'submitted',
            toolCall: questionCall,
            payload: response({ answers: [{ ...optionAnswer, type: 'other', value: 'Custom scope' }] })
        },
        {
            status: 'cancelled',
            toolCall: questionCall,
            payload: response({ status: 'cancelled', answers: [optionAnswer] })
        }
    ])(
        'persists a real graph interrupt and resumes $status with $toolCall.args',
        async ({ status, toolCall, payload }) => {
            const strategy = new RequestUserInputMiddleware()
            const middleware = await strategy.createMiddleware({}, formContext())
            const State = Annotation.Root({ result: Annotation<string> })
            const graph = new StateGraph(State)
                .addNode('ask', async () => {
                    const result = await middleware.tools![0].invoke({ ...toolCall, type: 'tool_call' })
                    if (!(result instanceof ToolMessage) || typeof result.content !== 'string')
                        throw new Error('Expected a tool message')
                    return { result: result.content }
                })
                .addEdge(START, 'ask')
                .addEdge('ask', END)
                .compile({ checkpointer: new MemorySaver() })
            const config = { configurable: { thread_id: `form-${status}` } }
            await graph.invoke({}, config)
            const snapshot = await graph.getState(config)
            expect(snapshot.tasks[0].interrupts[0].value).toEqual({ clientToolCalls: [toolCall] })
            expect(snapshot.values.result).toBeUndefined()
            const completed = await graph.invoke(
                new Command({ resume: { toolMessages: [{ ...payload, tool_call_id: toolCall.id }] } }),
                config
            )
            expect(JSON.parse(completed.result)).toMatchObject({
                requestId: call.id,
                status,
                schemaVersion: 1,
                purpose: 'clarification'
            })
            if (status === 'cancelled') expect(JSON.parse(completed.result).answers).toEqual([])
            expect((await graph.getState(config)).next).toEqual([])
        }
    )
})
