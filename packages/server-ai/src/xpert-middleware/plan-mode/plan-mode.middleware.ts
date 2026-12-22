import { Injectable } from '@nestjs/common'
import { SystemMessage } from '@langchain/core/messages'
import { REQUEST_USER_INPUT_TOOL_NAME } from '@xpert-ai/chatkit-types'
import type { TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import {
    AgentMiddlewareStrategy,
    type AgentMiddleware,
    type IAgentMiddlewareContext,
    type IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { isPlanModeEnabledFromState } from '../../shared/agent/plan-mode'
import { builtinIcon } from '../../shared/icons/builtin-icons'
import { CONFIRM_PLAN, PLAN_MODE_MIDDLEWARE } from './constants'
import { createConfirmPlanTool } from './confirm-plan.tool'
import { currentPlanDecision, planModeState, planTurn } from './plan-mode-state'
import { getPlanModePrompt, reviewedPlanPrompts } from './prompts'

@Injectable()
@AgentMiddlewareStrategy(PLAN_MODE_MIDDLEWARE)
export class PlanModeMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: PLAN_MODE_MIDDLEWARE,
        label: { en_US: 'Plan mode', zh_Hans: '计划模式' },
        description: {
            en_US: 'Review a proposed plan before continuing the task.',
            zh_Hans: '先查看并确认计划，再继续执行任务。'
        },
        builtin: true,
        icon: { type: 'svg', value: builtinIcon('tasks') },
        configSchema: { type: 'object', properties: {}, additionalProperties: false }
    }

    getToolNames() {
        return [CONFIRM_PLAN]
    }

    createMiddleware(_options: unknown, _context: IAgentMiddlewareContext): AgentMiddleware {
        const confirm = createConfirmPlanTool()
        return {
            name: PLAN_MODE_MIDDLEWARE,
            tools: [confirm],
            stateSchema: planModeState,
            wrapModelCall: (request, handler) => {
                const { state, runtime } = request
                const planning = isPlanModeEnabledFromState(state)
                const decision = planning
                    ? currentPlanDecision(state, planTurn(state, runtime.configurable))
                    : undefined
                const tools = planning && !decision ? request.tools : request.tools.filter((tool) => tool !== confirm)
                if (!planning) return handler({ ...request, tools })
                const prompt = decision
                    ? reviewedPlanPrompts[decision]
                    : getPlanModePrompt(
                          tools.some((tool) => tool.name === REQUEST_USER_INPUT_TOOL_NAME),
                          tools.includes(confirm)
                      )
                const content = request.systemMessage?.content ?? ''
                return handler({
                    ...request,
                    tools,
                    systemMessage: new SystemMessage({
                        content:
                            typeof content === 'string'
                                ? `${content}\n\n${prompt}`
                                : [...content, { type: 'text', text: prompt }]
                    })
                })
            }
        }
    }
}
