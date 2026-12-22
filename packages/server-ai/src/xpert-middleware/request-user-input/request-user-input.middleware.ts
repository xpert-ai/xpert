import { builtinIcon } from '../../shared/icons/builtin-icons'
import { Injectable } from '@nestjs/common'
import { REQUEST_USER_INPUT_TOOL_NAME } from '@xpert-ai/chatkit-types'
import type { TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import {
    AgentMiddlewareStrategy,
    type AgentMiddleware,
    type IAgentMiddlewareContext,
    type IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { REQUEST_USER_INPUT_MIDDLEWARE_NAME } from './constants'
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
        return [REQUEST_USER_INPUT_TOOL_NAME]
    }

    createMiddleware(_options: unknown, _context: IAgentMiddlewareContext): AgentMiddleware {
        return {
            name: REQUEST_USER_INPUT_MIDDLEWARE_NAME,
            tools: [new RequestUserInputTool()]
        }
    }
}
