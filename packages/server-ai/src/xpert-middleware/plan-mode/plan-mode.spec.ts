import { AIMessage, SystemMessage } from '@langchain/core/messages'
import type { ModelRequest } from '@xpert-ai/plugin-sdk'
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { FakeStreamingChatModel } from '../../shared/agent/fake-streaming-chat-model'
import { hasExplicitPlanModeFlag, isPlanModeEnabledFromState } from '../../shared/agent/plan-mode'
import { createConfirmPlanTool } from './confirm-plan.tool'
import { PlanModeMiddleware } from './plan-mode.middleware'
import { RequestUserInputTool } from '../request-user-input/request-user-input.tool'

function createMiddleware() {
    return new PlanModeMiddleware().createMiddleware(
        {},
        {
            tenantId: 'tenant',
            userId: 'user',
            tools: new Map(),
            runtime: { createModelClient: jest.fn(), wrapWorkflowNodeExecution: jest.fn() },
            node: {
                id: 'input',
                key: 'input',
                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                provider: 'PlanModeMiddleware'
            }
        }
    )
}

describe('plan mode middleware helpers', () => {
    it('exposes and enforces an empty argument object for confirmation', () => {
        const confirmation = createConfirmPlanTool()
        expect(confirmation.description).toContain('exactly {}')
        expect(confirmation.schema.safeParse({}).success).toBe(true)
        expect(confirmation.schema.safeParse({ changeSummary: 'Approve' }).success).toBe(false)
        expect(confirmation.schema.safeParse({ approved: true }).success).toBe(false)
    })

    it('detects plan mode from human state', () => {
        expect(
            isPlanModeEnabledFromState({
                human: {
                    input: 'Plan this',
                    planMode: true
                }
            })
        ).toBe(true)
        expect(hasExplicitPlanModeFlag({ human: { planMode: false } })).toBe(true)
        expect(isPlanModeEnabledFromState({ human: { planMode: false } })).toBe(false)
        expect(hasExplicitPlanModeFlag({ human: { input: 'Plan this' } })).toBe(false)
    })

    it('asks for clarification and requests approval through distinct tools', async () => {
        const middleware = await createMiddleware()
        const handler = jest.fn(async (request: ModelRequest) => {
            void request
            return new AIMessage('plan')
        })
        await middleware.wrapModelCall!(
            {
                model: new FakeStreamingChatModel({}),
                messages: [],
                tools: [new RequestUserInputTool(), ...middleware.tools!],
                systemMessage: new SystemMessage('base'),
                state: { messages: [], human: { planMode: true } },
                runtime: {}
            },
            handler
        )

        const { tools, systemMessage } = handler.mock.calls[0][0]
        expect(tools.map((tool) => tool.name)).toEqual(['request_user_input', 'confirm_plan'])
        const text = systemMessage.content
        expect(text).toContain('one round of clarification')
        expect(text).toContain('never grant approval')
        expect(text).toContain('conservative assumptions')
        expect(text).toContain('withhold the deliverable')
        expect(text).toContain('complete Markdown plan')
        expect(text).toContain('Do not use a code fence.')
        expect(text).toContain('SAME assistant message')
        expect(text).toContain('confirm_plan alone with {}')
        expect(text).toContain('On rejection or unverified approval, stop')
        expect(text).not.toMatch(/implement_plan|implementation_confirmation|Yes, implement this plan/)
    })

    it('ends after the plan when confirmation is disabled', async () => {
        const middleware = await createMiddleware()
        const handler = jest.fn(async (request: ModelRequest) => {
            const content = request.systemMessage?.content
            expect(content).toContain('End the turn after the plan.')
            expect(content).toContain('Do not implement')
            expect(content).not.toContain('implement_plan')
            expect(request.tools).toEqual([])
            return new AIMessage('plan')
        })
        await middleware.wrapModelCall!(
            {
                model: new FakeStreamingChatModel({}),
                messages: [],
                tools: [],
                systemMessage: new SystemMessage('base'),
                state: { messages: [], human: { planMode: true } },
                runtime: {}
            },
            handler
        )
        expect(handler).toHaveBeenCalledTimes(1)
    })

    it('removes only its own confirmation tool in ordinary chat and preserves the original prompt', async () => {
        const middleware = createMiddleware()
        const foreign = createMiddleware().tools![0]
        const own = middleware.tools![0]
        const systemMessage = new SystemMessage('original')
        const handler = jest.fn(async (_request: ModelRequest) => new AIMessage('done'))
        const tools = [own, foreign]
        await middleware.wrapModelCall!(
            {
                model: new FakeStreamingChatModel({}),
                messages: [],
                tools,
                systemMessage,
                state: { messages: [], human: { planMode: false } },
                runtime: {}
            },
            handler
        )
        expect(handler.mock.calls[0][0].tools).toEqual([foreign])
        expect(handler.mock.calls[0][0].systemMessage).toBe(systemMessage)
        expect(tools).toEqual([own, foreign])
    })
})
