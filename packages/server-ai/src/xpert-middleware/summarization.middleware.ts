import { builtinIcon } from '../shared/icons/builtin-icons'
import { z } from 'zod/v3'
import { z as z4 } from 'zod/v4'
import { v4 as uuid } from 'uuid'
import {
    BaseMessage,
    AIMessage,
    SystemMessage,
    ToolMessage,
    RemoveMessage,
    trimMessages,
    HumanMessage,
    isSystemMessage,
    isAIMessage,
    mapChatMessagesToStoredMessages
} from '@langchain/core/messages'
import { BaseLanguageModel } from '@langchain/core/language_models/base'
import { interopSafeParse, InferInteropZodInput } from '@langchain/core/utils/types'
import { REMOVE_ALL_MESSAGES } from '@langchain/langgraph'
import { Injectable } from '@nestjs/common'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    getModelContextSize,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import {
    AiModelTypeEnum,
    ICopilotModel,
    JSONValue,
    TAgentMiddlewareMeta,
    TAgentRunnableConfigurable,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { isNil, omitBy } from 'lodash'
import { countTokensApproximately, hasToolCalls } from './utils'

export const DEFAULT_SUMMARY_PROMPT = `<role>
Context Extraction Assistant
</role>

<primary_objective>
Your sole objective in this task is to extract the highest quality/most relevant context from the conversation history below.
</primary_objective>

<objective_information>
You're nearing the total number of input tokens you can accept, so you must extract the highest quality/most relevant pieces of information from your conversation history.
This context will then overwrite the conversation history presented below. Because of this, ensure the context you extract is only the most important information to your overall goal.
</objective_information>

<instructions>
The conversation history below will be replaced with the context you extract in this step. Because of this, you must do your very best to extract and record all of the most important context from the conversation history.
You want to ensure that you don't repeat any actions you've already completed, so the context you extract from the conversation history should be focused on the most important information to your overall goal.
</instructions>

The user will message you with the full message history you'll be extracting context from, to then replace. Carefully read over it all, and think deeply about what information is most important to your overall goal that should be saved:

With all of this in mind, please carefully read over the entire conversation history, and extract the most important and relevant context to replace it so that you can free up space in the conversation history.
Respond ONLY with the extracted context. Do not include any additional information, or text before or after the extracted context.

<messages>
Messages to summarize:
{messages}
</messages>`

const DEFAULT_MESSAGES_TO_KEEP = 20
const DEFAULT_TRIM_TOKEN_LIMIT = 4000
const DEFAULT_FALLBACK_MESSAGE_COUNT = 15
const SEARCH_RANGE_FOR_TOOL_PAIRS = 5

const tokenCounterSchema = z
    .function()
    .args(z.array(z.custom<BaseMessage>()))
    .returns(z.union([z.number(), z.promise(z.number())]))
export type TokenCounter = (messages: BaseMessage[]) => number | Promise<number>

export const contextSizeSchema = z
    .object({
        fraction: z
            .number()
            .gt(0, 'Fraction must be greater than 0')
            .max(1, 'Fraction must be less than or equal to 1')
            .nullable()
            .optional(),
        tokens: z.number().positive('Tokens must be greater than 0').nullable().optional(),
        messages: z
            .number()
            .int('Messages must be an integer')
            .positive('Messages must be greater than 0')
            .nullable()
            .optional()
    })
    .refine(
        (data) => {
            const count = [data.fraction, data.tokens, data.messages].filter((v) => v != null).length
            return count === 1
        },
        {
            message: 'At least one of fraction, tokens, or messages must be provided'
        }
    )
export type ContextSize = z.infer<typeof contextSizeSchema>

export const keepSchema = z
    .object({
        fraction: z
            .number()
            .min(0, 'Messages must be non-negative')
            .max(1, 'Fraction must be less than or equal to 1')
            .nullable()
            .optional(),
        tokens: z.number().min(0, 'Tokens must be greater than or equal to 0').nullable().optional(),
        messages: z
            .number()
            .int('Messages must be an integer')
            .min(0, 'Messages must be non-negative')
            .nullable()
            .optional()
    })
    .refine(
        (data) => {
            const count = [data.fraction, data.tokens, data.messages].filter((v) => v != null).length
            return count === 1
        },
        {
            message: 'Exactly one of fraction, tokens, or messages must be provided'
        }
    )
export type KeepSize = z.infer<typeof keepSchema>

const contextSchema = z.object({
    model: z.custom<ICopilotModel>(),
    trigger: contextSizeSchema.nullable().optional(),
    keep: keepSchema.nullable().optional(),
    tokenCounter: tokenCounterSchema.nullable().optional(),
    summaryPrompt: z.string().default(DEFAULT_SUMMARY_PROMPT),
    /**
     * Number of tokens to trim to before summarizing
     */
    trimTokensToSummarize: z.number().nullable().optional(),
    summaryPrefix: z.string().nullable().optional()
})

export type SummarizationMiddlewareConfig = InferInteropZodInput<typeof contextSchema>

@Injectable()
@AgentMiddlewareStrategy('SummarizationMiddleware')
export class SummarizationMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: 'SummarizationMiddleware',
        label: {
            en_US: 'Summarization Middleware',
            zh_Hans: '上下文压缩中间件'
        },
        icon: {
            type: 'svg',
            value: builtinIcon('summary')
        },
        description: {
            en_US: 'Middleware that summarizes conversation history to manage token limits.',
            zh_Hans: '用于总结对话历史以管理令牌限制的中间件。'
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
                trigger: {
                    type: 'object',
                    title: {
                        en_US: 'Summarization Trigger',
                        zh_Hans: '压缩触发条件'
                    },
                    properties: {
                        fraction: {
                            type: 'number',
                            title: {
                                en_US: 'Fraction of Context Size',
                                zh_Hans: '上下文大小的比例'
                            },
                            description: {
                                en_US: "Fraction of the model's context size to use to trigger summarization",
                                zh_Hans: '用作触发压缩的模型上下文大小的比例'
                            }
                        },
                        tokens: {
                            type: 'number',
                            title: {
                                en_US: 'Number of Tokens',
                                zh_Hans: '词元数量'
                            },
                            description: {
                                en_US: 'Number of tokens to use as the trigger',
                                zh_Hans: '用作触发的词元数量'
                            }
                        },
                        messages: {
                            type: 'number',
                            title: {
                                en_US: 'Number of Messages',
                                zh_Hans: '消息数量'
                            },
                            description: {
                                en_US: 'Number of messages to use as the trigger',
                                zh_Hans: '用作触发的消息数量'
                            }
                        }
                    }
                },
                keep: {
                    type: 'object',
                    title: {
                        en_US: 'Keep Conditions',
                        zh_Hans: '保留设置'
                    },
                    properties: {
                        fraction: {
                            type: 'number',
                            title: {
                                en_US: 'Fraction of Context Size',
                                zh_Hans: '上下文大小的比例'
                            },
                            description: {
                                en_US: "Fraction of the model's context size to always keep",
                                zh_Hans: '始终保留的模型上下文大小的比例'
                            }
                        },
                        tokens: {
                            type: 'number',
                            title: {
                                en_US: 'Number of Tokens',
                                zh_Hans: '词元数量'
                            },
                            description: {
                                en_US: 'Number of tokens to always keep',
                                zh_Hans: '始终保留的词元数量'
                            }
                        },
                        messages: {
                            type: 'number',
                            title: {
                                en_US: 'Messages to Keep',
                                zh_Hans: '保留的消息'
                            },
                            description: {
                                en_US: 'Number of recent messages to always keep',
                                zh_Hans: '始终保留的最近消息数量'
                            }
                        }
                    }
                },
                summaryPrompt: {
                    type: 'string',
                    title: {
                        en_US: 'Summary Prompt',
                        zh_Hans: '总结提示'
                    },
                    description: {
                        en_US: 'Prompt template used for summarization',
                        zh_Hans: '用于压缩的提示模板'
                    },
                    'x-ui': {
                        component: 'textarea',
                        span: 2
                    }
                },
                summaryPrefix: {
                    type: 'string',
                    title: {
                        en_US: 'Summary Prefix',
                        zh_Hans: '总结前缀'
                    },
                    description: {
                        en_US: 'Prefix to add before the summary',
                        zh_Hans: '在总结前添加的前缀'
                    },
                    'x-ui': {
                        component: 'textarea',
                        span: 2
                    }
                }
            }
        }
    }

    async createMiddleware(options: SummarizationMiddlewareConfig, context: IAgentMiddlewareContext) {
        const { data: userOptions, error } = interopSafeParse(contextSchema, options)
        if (error) {
            throw new Error(`Invalid summarization middleware options: ${z4.prettifyError(error)}`)
        }

        const model = await context.runtime.createModelClient<BaseLanguageModel>(userOptions.model, {
            usageCallback: (event) => {
                console.log('[Middleware Summarization] Model Usage:', event)
            }
        })

        return {
            name: 'SummarizationMiddleware',
            tools: [],
            beforeModel: async (state, runtime) => {
                const trigger: ContextSize | undefined = userOptions.trigger
                const keep: KeepSize | undefined = userOptions.keep

                const runtimeContext = (runtime as { context?: any })?.context
                const resolvedTrigger = runtimeContext?.trigger !== undefined ? runtimeContext.trigger : trigger
                const resolvedKeep =
                    runtimeContext?.keep !== undefined
                        ? runtimeContext.keep
                        : (keep ?? { messages: DEFAULT_MESSAGES_TO_KEEP })

                const validatedKeep = omitBy(keepSchema.parse(resolvedKeep), isNil)

                let triggerConditions: ContextSize[] = []
                if (resolvedTrigger === undefined) {
                    triggerConditions = []
                } else {
                    triggerConditions = [omitBy(contextSizeSchema.parse(resolvedTrigger), isNil)]
                }

                const requiresProfile = triggerConditions.some((c) => 'fraction' in c) || 'fraction' in validatedKeep

                const modelContextSize = getModelContextSize(userOptions.model)
                if (requiresProfile && typeof modelContextSize !== 'number') {
                    throw new Error(
                        'Model profile information is required to use fractional token limits. ' +
                            'Use absolute token counts instead.'
                    )
                }

                const summaryPrompt =
                    runtimeContext?.summaryPrompt === DEFAULT_SUMMARY_PROMPT
                        ? (userOptions.summaryPrompt ?? DEFAULT_SUMMARY_PROMPT)
                        : (runtimeContext?.summaryPrompt ?? userOptions.summaryPrompt ?? DEFAULT_SUMMARY_PROMPT)

                const trimTokensToSummarize =
                    runtimeContext?.trimTokensToSummarize ??
                    runtimeContext?.trimTokenLimit ??
                    userOptions.trimTokensToSummarize ??
                    DEFAULT_TRIM_TOKEN_LIMIT

                ensureMessageIds(state.messages)

                const tokenCounter =
                    runtimeContext?.tokenCounter !== undefined
                        ? runtimeContext.tokenCounter
                        : (userOptions.tokenCounter ?? countTokensApproximately)

                const totalTokens = await tokenCounter(state.messages)
                const doSummarize = await shouldSummarize(
                    state.messages,
                    totalTokens,
                    triggerConditions,
                    modelContextSize
                )

                if (!doSummarize) {
                    return
                }

                const { systemPrompt, conversationMessages } = splitSystemMessage(state.messages)
                const cutoffIndex = await determineCutoffIndex(
                    conversationMessages,
                    validatedKeep,
                    tokenCounter,
                    modelContextSize
                )

                if (cutoffIndex <= 0) {
                    return
                }

                const { messagesToSummarize, preservedMessages } = partitionMessages(
                    systemPrompt,
                    conversationMessages,
                    cutoffIndex
                )

                const configurable: TAgentRunnableConfigurable = runtime.configurable
                const { thread_id, checkpoint_ns, checkpoint_id, subscriber, executionId } = configurable
                return await context.runtime.wrapWorkflowNodeExecution(
                    async () => {
                        const summary = await createSummary(
                            messagesToSummarize,
                            model,
                            summaryPrompt,
                            tokenCounter,
                            trimTokensToSummarize
                        )

                        const prefix =
                            runtimeContext?.summaryPrefix ??
                            userOptions.summaryPrefix ??
                            'Here is a summary of the conversation to date:'

                        const summaryMessage = new HumanMessage({
                            content: `${prefix}\n\n${summary}`,
                            id: uuid()
                        })

                        return {
                            state: {
                                // summary: summaryMessage.content,
                                messages: [
                                    new RemoveMessage({ id: REMOVE_ALL_MESSAGES }),
                                    summaryMessage,
                                    ...preservedMessages
                                ]
                            },
                            output: summaryMessage.content as JSONValue
                        }
                    },
                    {
                        execution: {
                            category: 'workflow',
                            type: WorkflowNodeTypeEnum.MIDDLEWARE,
                            inputs: mapChatMessagesToStoredMessages(messagesToSummarize),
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
            }
        } as AgentMiddleware
    }
}

function ensureMessageIds(messages: BaseMessage[]): void {
    for (const msg of messages) {
        if (!msg.id) {
            msg.id = uuid()
        }
    }
}

function splitSystemMessage(messages: BaseMessage[]): {
    systemPrompt?: SystemMessage
    conversationMessages: BaseMessage[]
} {
    if (messages.length > 0 && isSystemMessage(messages[0])) {
        return {
            systemPrompt: messages[0] as SystemMessage,
            conversationMessages: messages.slice(1)
        }
    }
    return {
        conversationMessages: messages
    }
}

function partitionMessages(
    systemPrompt: SystemMessage | undefined,
    conversationMessages: BaseMessage[],
    cutoffIndex: number
): { messagesToSummarize: BaseMessage[]; preservedMessages: BaseMessage[] } {
    const messagesToSummarize = conversationMessages.slice(0, cutoffIndex)
    const preservedMessages = conversationMessages.slice(cutoffIndex)

    if (systemPrompt) {
        messagesToSummarize.unshift(systemPrompt)
    }

    return { messagesToSummarize, preservedMessages }
}

async function shouldSummarize(
    messages: BaseMessage[],
    totalTokens: number,
    triggerConditions: ContextSize[],
    modelContextSize?: number
): Promise<boolean> {
    if (triggerConditions.length === 0) {
        return false
    }

    for (const trigger of triggerConditions) {
        let conditionMet = true
        let hasAnyProperty = false

        if (trigger.messages !== undefined) {
            hasAnyProperty = true
            if (messages.length < trigger.messages) {
                conditionMet = false
            }
        }

        if (trigger.tokens !== undefined) {
            hasAnyProperty = true
            if (totalTokens < trigger.tokens) {
                conditionMet = false
            }
        }

        if (trigger.fraction !== undefined) {
            hasAnyProperty = true
            if (typeof modelContextSize === 'number') {
                const threshold = Math.floor(modelContextSize * trigger.fraction)
                if (totalTokens < threshold) {
                    conditionMet = false
                }
            } else {
                conditionMet = false
            }
        }

        if (hasAnyProperty && conditionMet) {
            return true
        }
    }

    return false
}

/**
 * Determine cutoff index respecting retention configuration
 */
async function determineCutoffIndex(
    messages: BaseMessage[],
    keep: ContextSize,
    tokenCounter: TokenCounter,
    modelContextSize?: number
): Promise<number> {
    if ('tokens' in keep || 'fraction' in keep) {
        const tokenBasedCutoff = await findTokenBasedCutoff(messages, keep, tokenCounter, modelContextSize)
        if (typeof tokenBasedCutoff === 'number') {
            return tokenBasedCutoff
        }
        /**
         * Fallback to message count if token-based fails
         */
        return findSafeCutoff(messages, DEFAULT_MESSAGES_TO_KEEP)
    }
    /**
     * find cutoff index based on message count
     */
    return findSafeCutoff(messages, keep.messages ?? DEFAULT_MESSAGES_TO_KEEP)
}

async function findTokenBasedCutoff(
    messages: BaseMessage[],
    keep: ContextSize,
    tokenCounter: TokenCounter,
    modelContextSize?: number
): Promise<number | undefined> {
    if (messages.length === 0) {
        return 0
    }

    let targetTokenCount: number

    if ('fraction' in keep && keep.fraction !== undefined) {
        if (typeof modelContextSize !== 'number') {
            return
        }
        targetTokenCount = Math.floor(modelContextSize * keep.fraction)
    } else if ('tokens' in keep && keep.tokens !== undefined) {
        targetTokenCount = Math.floor(keep.tokens)
    } else {
        return
    }

    if (targetTokenCount <= 0) {
        targetTokenCount = 1
    }

    const totalTokens = await tokenCounter(messages)
    if (totalTokens <= targetTokenCount) {
        return 0
    }

    let left = 0
    let right = messages.length
    let cutoffCandidate = messages.length
    const maxIterations = Math.floor(Math.log2(messages.length)) + 1

    for (let i = 0; i < maxIterations; i++) {
        if (left >= right) {
            break
        }

        const mid = Math.floor((left + right) / 2)
        const suffixTokens = await tokenCounter(messages.slice(mid))
        if (suffixTokens <= targetTokenCount) {
            cutoffCandidate = mid
            right = mid
        } else {
            left = mid + 1
        }
    }

    if (cutoffCandidate === messages.length) {
        cutoffCandidate = left
    }

    if (cutoffCandidate >= messages.length) {
        if (messages.length === 1) {
            return 0
        }
        cutoffCandidate = messages.length - 1
    }

    for (let i = cutoffCandidate; i >= 0; i--) {
        if (isSafeCutoffPoint(messages, i)) {
            return i
        }
    }

    return 0
}

/**
 * Find safe cutoff point that preserves AI/Tool message pairs
 */
function findSafeCutoff(messages: BaseMessage[], messagesToKeep: number): number {
    if (messages.length <= messagesToKeep) {
        return 0
    }

    const targetCutoff = messages.length - messagesToKeep

    for (let i = targetCutoff; i >= 0; i--) {
        if (isSafeCutoffPoint(messages, i)) {
            return i
        }
    }

    return 0
}

/**
 * Check if cutting at index would separate AI/Tool message pairs
 */
function isSafeCutoffPoint(messages: BaseMessage[], cutoffIndex: number): boolean {
    if (cutoffIndex >= messages.length) {
        return true
    }

    /**
     * Prevent preserved messages from starting with AI message containing tool calls
     */
    if (cutoffIndex < messages.length && isAIMessage(messages[cutoffIndex]) && hasToolCalls(messages[cutoffIndex])) {
        return false
    }

    const searchStart = Math.max(0, cutoffIndex - SEARCH_RANGE_FOR_TOOL_PAIRS)
    const searchEnd = Math.min(messages.length, cutoffIndex + SEARCH_RANGE_FOR_TOOL_PAIRS)

    for (let i = searchStart; i < searchEnd; i++) {
        if (!hasToolCalls(messages[i])) {
            continue
        }

        const toolCallIds = extractToolCallIds(messages[i] as AIMessage)
        if (cutoffSeparatesToolPair(messages, i, cutoffIndex, toolCallIds)) {
            return false
        }
    }

    return true
}

/**
 * Extract tool call IDs from an AI message
 */
function extractToolCallIds(aiMessage: AIMessage): Set<string> {
    const toolCallIds = new Set<string>()
    if (aiMessage.tool_calls) {
        for (const toolCall of aiMessage.tool_calls) {
            const id = typeof toolCall === 'object' && 'id' in toolCall ? toolCall.id : null
            if (id) {
                toolCallIds.add(id)
            }
        }
    }
    return toolCallIds
}

/**
 * Check if cutoff separates an AI message from its corresponding tool messages
 */
function cutoffSeparatesToolPair(
    messages: BaseMessage[],
    aiMessageIndex: number,
    cutoffIndex: number,
    toolCallIds: Set<string>
): boolean {
    for (let j = aiMessageIndex + 1; j < messages.length; j++) {
        const message = messages[j]
        if (ToolMessage.isInstance(message) && toolCallIds.has(message.tool_call_id)) {
            const aiBeforeCutoff = aiMessageIndex < cutoffIndex
            const toolBeforeCutoff = j < cutoffIndex
            if (aiBeforeCutoff !== toolBeforeCutoff) {
                return true
            }
        }
    }
    return false
}

/**
 * Generate summary for the given messages
 */
async function createSummary(
    messagesToSummarize: BaseMessage[],
    model: BaseLanguageModel,
    summaryPrompt: string,
    tokenCounter: TokenCounter,
    trimTokensToSummarize: number | undefined
): Promise<string> {
    if (!messagesToSummarize.length) {
        return 'No previous conversation history.'
    }

    const trimmedMessages = await trimMessagesForSummary(messagesToSummarize, tokenCounter, trimTokensToSummarize)

    if (!trimmedMessages.length) {
        return 'Previous conversation was too long to summarize.'
    }

    try {
        const formattedPrompt = summaryPrompt.replace('{messages}', JSON.stringify(trimmedMessages, null, 2))
        const response = await model.invoke(formattedPrompt)
        const content = response.content
        if (typeof content === 'string') {
            return content.trim()
        } else if (Array.isArray(content)) {
            const textContent = content
                .map((item) => {
                    if (typeof item === 'string') return item
                    if (typeof item === 'object' && item !== null && 'text' in item) {
                        return (item as { text: string }).text
                    }
                    return ''
                })
                .join('')
            return textContent.trim()
        }
        return 'Error generating summary: Invalid response format'
    } catch (e) {
        return `Error generating summary: ${e}`
    }
}

/**
 * Trim messages to fit within summary generation limits
 */
async function trimMessagesForSummary(
    messages: BaseMessage[],
    tokenCounter: TokenCounter,
    trimTokensToSummarize: number | undefined
): Promise<BaseMessage[]> {
    if (trimTokensToSummarize === undefined) {
        return messages
    }

    try {
        return await trimMessages(messages, {
            maxTokens: trimTokensToSummarize,
            tokenCounter: async (msgs) => tokenCounter(msgs),
            strategy: 'last',
            allowPartial: true,
            includeSystem: true
        })
    } catch {
        /**
         * Fallback to last N messages if trimming fails
         */
        return messages.slice(-DEFAULT_FALLBACK_MESSAGE_COUNT)
    }
}
