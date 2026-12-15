import { builtinIcon } from '../shared/icons/builtin-icons'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { BaseLanguageModel } from '@langchain/core/language_models/base'
import { BaseMessage, SystemMessage, mapChatMessagesToStoredMessages } from '@langchain/core/messages'
import { InferInteropZodInput, interopSafeParse } from '@langchain/core/utils/types'
import {
    AiModelTypeEnum,
    ChatMessageEventTypeEnum,
    ICopilotModel,
    JSONValue,
    TAgentMiddlewareMeta,
    TAgentRunnableConfigurable,
    TChatEventMessage,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy,
    JsonSchemaValidator
} from '@xpert-ai/plugin-sdk'
import { v4 as uuid } from 'uuid'
import { z } from 'zod/v3'
import { z as z4 } from 'zod/v4'

const DEFAULT_PROMPT = `You are given the full conversation history. Produce a JSON object that strictly matches the provided schema. Return only valid JSON without extra text.`
const DEFAULT_EVENT_TYPE = 'structured_output'
const DEFAULT_EVENT_TITLE = 'Structured Output'
const DEFAULT_OUTPUT_METHOD = 'jsonSchema'

type StructuredOutputRuntimeContext = {
    prompt?: string
    outputSchema?: string
    outputMethod?: string
    eventType?: string
    eventTitle?: string
}

const contextSchema = z.object({
    model: z.custom<ICopilotModel>(),
    prompt: z.string().optional().nullable(),
    outputSchema: z.string().optional().nullable(),
    outputMethod: z.string().optional().nullable(),
    eventType: z.string().optional().nullable(),
    eventTitle: z.string().optional().nullable()
})
export type StructuredOutputMiddlewareConfig = InferInteropZodInput<typeof contextSchema>

const STRUCTURED_OUTPUT_MIDDLEWARE_NAME = 'StructuredOutputMiddleware'

@Injectable()
@AgentMiddlewareStrategy(STRUCTURED_OUTPUT_MIDDLEWARE_NAME)
export class StructuredOutputMiddleware implements IAgentMiddlewareStrategy {
    meta: TAgentMiddlewareMeta = {
        name: STRUCTURED_OUTPUT_MIDDLEWARE_NAME,
        label: {
            en_US: 'Structured Output Event Middleware',
            zh_Hans: '结构化输出事件中间件'
        },
        description: {
            en_US: 'Generates structured output from the current conversation and emits it as a chat event.',
            zh_Hans: '基于当前对话生成结构化输出，并通过聊天事件发送给客户端。'
        },
        icon: {
            type: 'svg',
            value: builtinIcon('structured')
        },
        configSchema: {
            type: 'object',
            properties: {
                model: {
                    type: 'object',
                    title: {
                        en_US: 'LLM',
                        zh_Hans: '大语言模型'
                    },
                    'x-ui': {
                        component: 'ai-model-select',
                        span: 2,
                        inputs: {
                            modelType: AiModelTypeEnum.LLM,
                            hiddenLabel: true
                        }
                    }
                },
                prompt: {
                    type: 'string',
                    title: {
                        en_US: 'Prompt',
                        zh_Hans: '提示词'
                    },
                    description: {
                        en_US: 'Custom system prompt for structured output generation.',
                        zh_Hans: '结构化输出生成的自定义系统提示词。'
                    },
                    'x-ui': {
                        component: 'textarea',
                        span: 2
                    }
                },
                outputSchema: {
                    type: 'string',
                    title: {
                        en_US: 'Output Schema',
                        zh_Hans: '输出结构 Schema'
                    },
                    description: {
                        en_US: 'JSON schema describing the output structure.',
                        zh_Hans: '描述输出结构的 JSON Schema。'
                    },
                    'x-ui': {
                        component: 'code-editor',
                        inputs: {
                            language: 'json',
                            editable: true,
                            lineNumbers: true
                        },
                        styles: {
                            'min-height': '150px'
                        }
                    }
                },
                outputMethod: {
                    type: 'string',
                    title: {
                        en_US: 'Output Method',
                        zh_Hans: '输出方式'
                    },
                    description: {
                        en_US: 'Structured output method supported by the model.',
                        zh_Hans: '模型支持的结构化输出方式。'
                    },
                    enum: ['jsonSchema', 'jsonMode', 'functionCalling']
                },
                eventType: {
                    type: 'string',
                    title: {
                        en_US: 'Event Type',
                        zh_Hans: '事件类型'
                    },
                    description: {
                        en_US: 'Custom type field for emitted chat event.',
                        zh_Hans: '发送事件时的自定义类型字段。'
                    }
                },
                eventTitle: {
                    type: 'string',
                    title: {
                        en_US: 'Event Title',
                        zh_Hans: '事件标题'
                    },
                    description: {
                        en_US: 'Title shown in the event message.',
                        zh_Hans: '事件消息显示的标题。'
                    }
                }
            }
        } as TAgentMiddlewareMeta['configSchema']
    }

    async createMiddleware(
        options: StructuredOutputMiddlewareConfig,
        context: IAgentMiddlewareContext
    ): Promise<AgentMiddleware> {
        const { data: userOptions, error } = interopSafeParse(contextSchema, options)
        if (error) {
            throw new Error(`StructuredOutputMiddleware configuration error: ${z4.prettifyError(error)}`)
        }

        const model = await context.runtime.createModelClient<BaseLanguageModel>(userOptions.model, {
            usageCallback: () => {
                return
            }
        })

        return {
            name: STRUCTURED_OUTPUT_MIDDLEWARE_NAME,
            tools: [],
            afterAgent: async (state, runtime) => {
                const runtimeContext = (runtime as { context?: StructuredOutputRuntimeContext })?.context
                const outputSchema = runtimeContext?.outputSchema ?? userOptions.outputSchema ?? null
                if (!outputSchema) {
                    return
                }

                const prompt = runtimeContext?.prompt ?? userOptions.prompt ?? DEFAULT_PROMPT
                const outputMethod = runtimeContext?.outputMethod ?? userOptions.outputMethod ?? DEFAULT_OUTPUT_METHOD
                const eventType = runtimeContext?.eventType ?? userOptions.eventType ?? DEFAULT_EVENT_TYPE
                const eventTitle = runtimeContext?.eventTitle ?? userOptions.eventTitle ?? DEFAULT_EVENT_TITLE

                const schema = new JsonSchemaValidator().parseAndValidate(outputSchema)
                const structuredModel = model.withStructuredOutput?.(schema, { method: outputMethod })
                if (!structuredModel) {
                    throw new Error('Structured output is not supported by the selected model')
                }

                const messages: BaseMessage[] = prompt
                    ? [new SystemMessage({ content: prompt }), ...(state.messages ?? [])]
                    : [...(state.messages ?? [])]

                const configurable = runtime.configurable as TAgentRunnableConfigurable
                const { thread_id, checkpoint_ns, checkpoint_id, subscriber, executionId, agentKey, xpertName } =
                    configurable ?? {}

                try {
                    const response = await context.runtime.wrapWorkflowNodeExecution(
                        async () => {
                            const response = await structuredModel.invoke(messages)
                            return {
                                state: response,
                                output: response as JSONValue
                            }
                        },
                        {
                            execution: {
                                category: 'workflow',
                                type: WorkflowNodeTypeEnum.MIDDLEWARE,
                                inputs: {
                                    prompt,
                                    messages: mapChatMessagesToStoredMessages(state.messages ?? [])
                                },
                                parentId: executionId,
                                threadId: thread_id,
                                checkpointNs: checkpoint_ns,
                                checkpointId: checkpoint_id,
                                agentKey: context.node.key,
                                title: context.node.title
                            },
                            subscriber
                        }
                    )

                    const eventData: TChatEventMessage & {
                        id: string
                        data?: JSONValue
                        executionId?: string
                        agentKey?: string
                        xpertName?: string
                    } = {
                        id: uuid(),
                        type: eventType,
                        title: eventTitle,
                        status: 'success',
                        created_date: new Date().toISOString(),
                        data: response,
                        executionId,
                        agentKey,
                        xpertName
                    }

                    await dispatchCustomEvent(ChatMessageEventTypeEnum.ON_CHAT_EVENT, eventData)
                } catch (err) {
                    const eventData: TChatEventMessage & {
                        id: string
                        executionId?: string
                        agentKey?: string
                        xpertName?: string
                    } = {
                        id: uuid(),
                        type: eventType,
                        title: eventTitle,
                        status: 'fail',
                        created_date: new Date().toISOString(),
                        error: err instanceof Error ? err.message : String(err),
                        executionId,
                        agentKey,
                        xpertName
                    }
                    await dispatchCustomEvent(ChatMessageEventTypeEnum.ON_CHAT_EVENT, eventData)
                }
            }
        }
    }
}
