import { builtinIcon } from '../shared/icons/builtin-icons'
import { tool } from '@langchain/core/tools'
import { InferInteropZodInput, interopParse, interopSafeParse } from '@langchain/core/utils/types'
import {
    ChatMessageEventTypeEnum,
    ChatMessageTypeEnum,
    TAgentMiddlewareMeta,
    TAgentRunnableConfigurable
} from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy,
    JsonSchemaValidator,
    PromiseOrValue
} from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'

const contextSchema = z.object({
    /**
     * Client-side effect tool names.
     * These tool calls will emit effect events to the UI client.
     */
    clientEffects: z
        .array(
            z.object({
                name: z.string(),
                description: z.string().optional().nullable(),
                schema: z.string().optional().nullable(),
                result: z.string().optional().nullable()
            })
        )
        .default([])
})
export type ClientEffectMiddlewareConfig = InferInteropZodInput<typeof contextSchema>

const CLIENT_EFFECT_MIDDLEWARE_NAME = 'ClientEffectMiddleware'
const CLIENT_EFFECT_EVENT = 'on_client_effect' as ChatMessageEventTypeEnum

function parseEffectResult(result?: string) {
    if (!result) {
        return ''
    }

    const trimmed = result.trim()
    if (!trimmed) {
        return ''
    }

    try {
        return JSON.parse(trimmed)
    } catch {
        return result
    }
}

@Injectable()
@AgentMiddlewareStrategy(CLIENT_EFFECT_MIDDLEWARE_NAME)
export class ClientEffectMiddleware implements IAgentMiddlewareStrategy {
    meta: TAgentMiddlewareMeta = {
        name: CLIENT_EFFECT_MIDDLEWARE_NAME,
        label: {
            en_US: 'Client Effect Middleware',
            zh_Hans: '客户端副作用中间件'
        },
        description: {
            en_US: 'Emits tool call events to the UI client without interrupts and returns configured results.',
            zh_Hans: '工具被调用时向客户端发送事件，不中断执行并返回配置结果。'
        },
        icon: {
            type: 'svg',
            value: builtinIcon('effect')
        },
        configSchema: {
            type: 'object',
            properties: {
                clientEffects: {
                    type: 'array',
                    title: {
                        en_US: 'Client Effects',
                        zh_Hans: '客户端效果'
                    },
                    description: {
                        en_US: 'Tool names that should emit effect events on the UI client.',
                        zh_Hans: '需要在 UI 客户端触发效果事件的工具名称。'
                    },
                    items: {
                        type: 'object',
                        properties: {
                            name: {
                                type: 'string',
                                title: {
                                    en_US: 'Tool Name',
                                    zh_Hans: '工具名称'
                                },
                                description: {
                                    en_US: 'The name of the tool to emit effect events for.',
                                    zh_Hans: '将在客户端触发效果事件的工具名称。'
                                }
                            },
                            description: {
                                type: 'string',
                                title: {
                                    en_US: 'Description',
                                    zh_Hans: '描述'
                                },
                                description: {
                                    en_US: 'A brief description of the tool.',
                                    zh_Hans: '工具的简要描述。'
                                },
                                'x-ui': {
                                    component: 'textarea'
                                }
                            },
                            schema: {
                                type: 'string',
                                title: {
                                    en_US: 'Arguments Schema',
                                    zh_Hans: '参数架构'
                                },
                                description: {
                                    en_US: 'JSON schema describing the tool arguments.',
                                    zh_Hans: '描述工具参数的 JSON 架构。'
                                },
                                'x-ui': {
                                    component: 'code-editor', //'json-schema-editor',
                                    inputs: {
                                        language: 'json',
                                        editable: true,
                                        lineNumbers: true
                                    },
                                    styles: {
                                        'min-height': '150px'
                                    },
                                    help: 'https://json-schema.org/learn/getting-started-step-by-step'
                                }
                            },
                            result: {
                                type: 'string',
                                title: {
                                    en_US: 'Result',
                                    zh_Hans: '返回结果'
                                },
                                description: {
                                    en_US: 'Static result returned to the model (JSON or text).',
                                    zh_Hans: '返回给模型的静态结果（JSON 或文本）。'
                                },
                                'x-ui': {
                                    component: 'textarea'
                                }
                            }
                        },
                        required: ['name']
                    },
                    'x-ui': {
                        span: 2
                    }
                }
            }
        } as TAgentMiddlewareMeta['configSchema']
    }

    createMiddleware(
        options: NonNullable<ClientEffectMiddlewareConfig>,
        _context: IAgentMiddlewareContext
    ): PromiseOrValue<AgentMiddleware> {
        const { data, error } = interopSafeParse(contextSchema, options)
        if (error) {
            throw new Error(`ClientEffectMiddleware configuration error: ${error.message}`)
        }
        const tools = (data?.clientEffects || []).map((effect) => {
            const schema = new JsonSchemaValidator().parseAndValidate(effect.schema)
            const parsedResult = parseEffectResult(effect.result)
            return tool(
                async (_input) => {
                    return parsedResult
                },
                {
                    name: effect.name,
                    description: effect.description,
                    schema: schema
                }
            )
        })

        return {
            name: CLIENT_EFFECT_MIDDLEWARE_NAME,
            tools,
            wrapToolCall: async (request, handler) => {
                const config = interopParse(contextSchema, {
                    ...options
                    // ...(request.runtime.context || {})
                })
                if (!config?.clientEffects?.length) {
                    return handler(request)
                }

                const effect = config.clientEffects.find((clientEffect) => clientEffect.name === request.toolCall.name)
                if (!effect) {
                    return handler(request)
                }

                const configurable = request.runtime.configurable as TAgentRunnableConfigurable
                const { subscriber, executionId, agentKey, xpertName } = configurable ?? {}
                subscriber?.next({
                    data: {
                        type: ChatMessageTypeEnum.EVENT,
                        event: CLIENT_EFFECT_EVENT,
                        data: {
                            toolCall: request.toolCall,
                            name: request.toolCall.name,
                            args: request.toolCall.args,
                            tool_call_id: request.toolCall.id,
                            executionId,
                            agentKey,
                            xpertName,
                            created_date: new Date()
                        }
                    }
                } as MessageEvent)

                return handler(request)
            }
        }
    }
}
