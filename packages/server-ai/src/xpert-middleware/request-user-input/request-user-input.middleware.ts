import { builtinIcon } from '../../shared/icons/builtin-icons'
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
import { CONFIRM_PLAN, REQUEST_USER_INPUT_MIDDLEWARE_NAME } from './constants'
import { createConfirmPlanTool } from './confirm-plan.tool'
import { clarificationPrompt, getPlanModePrompt } from './prompts'
import { RequestUserInputTool } from './request-user-input.tool'

@Injectable()
@AgentMiddlewareStrategy(REQUEST_USER_INPUT_MIDDLEWARE_NAME)
export class RequestUserInputMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: REQUEST_USER_INPUT_MIDDLEWARE_NAME,
        label: { en_US: 'Ask for user input', zh_Hans: '向用户提问' },
        description: {
            en_US: 'Ask for missing information and wait for the user to submit a response.',
            zh_Hans: '询问缺少的信息，等待用户提交回答后继续任务。'
        },
        builtin: true,
        icon: {
            type: 'svg',
            value: builtinIcon('question')
        },
        configSchema: { type: 'object', properties: {}, additionalProperties: false }
    }

    getToolNames() {
        return [REQUEST_USER_INPUT_TOOL_NAME, CONFIRM_PLAN]
    }

    createMiddleware(_options: unknown, _context: IAgentMiddlewareContext): AgentMiddleware {
        const ask = new RequestUserInputTool()
        const confirm = createConfirmPlanTool()
        return {
            name: REQUEST_USER_INPUT_MIDDLEWARE_NAME,
            tools: [ask, confirm],
            wrapModelCall: (request, handler) => {
                const plan = isPlanModeEnabledFromState(request.state)
                const tools = plan ? request.tools : request.tools.filter((tool) => tool !== confirm)
                const canAsk = tools.includes(ask)
                if (!plan && !canAsk) return handler({ ...request, tools })
                const prompt = plan ? getPlanModePrompt(canAsk, tools.includes(confirm)) : clarificationPrompt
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
