import { builtinIcon } from '../../shared/icons/builtin-icons'
import { tool } from '@langchain/core/tools'
import { getToolCallIdFromConfig, TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import { BadRequestException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { createHash } from 'crypto'
import { z } from 'zod/v3'
import { KNOWLEDGEBASE_WRITER_MIDDLEWARE, WRITE_KNOWLEDGE_CHUNK_TOOL } from './agent-knowledge-writer.constants'
import { TAgentKnowledgeChunkInputMetadata, WriteAgentKnowledgeChunkCommand } from '../commands'

type JsonPrimitive = string | number | boolean | null
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

const jsonPrimitiveSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])
const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
    z.union([jsonPrimitiveSchema, z.array(jsonValueSchema), z.record(jsonValueSchema)])
)
const metadataSchema: z.ZodType<TAgentKnowledgeChunkInputMetadata> = z.record(jsonValueSchema)

const baseSchema = z.object({
    text: z.string().min(1).describe('Text chunk content to append into the target knowledgebase'),
    title: z.string().optional().describe('Optional chunk title stored with the chunk metadata'),
    metadata: metadataSchema.optional().describe('Optional JSON metadata stored with the chunk')
})

type TBaseWriteInput = {
    text: string
    title?: string
    metadata?: TAgentKnowledgeChunkInputMetadata
}

type TMultiKnowledgebaseWriteInput = TBaseWriteInput & {
    knowledgebaseId?: string
}

@Injectable()
@AgentMiddlewareStrategy(KNOWLEDGEBASE_WRITER_MIDDLEWARE)
export class KnowledgebaseWriterMiddleware implements IAgentMiddlewareStrategy<Record<string, never>> {
    readonly meta: TAgentMiddlewareMeta = {
        name: KNOWLEDGEBASE_WRITER_MIDDLEWARE,
        label: {
            en_US: 'Knowledgebase Writer',
            zh_Hans: '知识库写入器'
        },
        description: {
            en_US: 'Append agent-authored text chunks into the knowledgebases connected to the current agent.',
            zh_Hans: '将当前 agent 主动沉淀的文本块追加写入该 agent 已连接的知识库。'
        },
        icon: {
            type: 'svg',
            value: builtinIcon('write')
        },
        configSchema: {
            type: 'object',
            properties: {}
        }
    }

    constructor(private readonly commandBus: CommandBus) {}

    async createMiddleware(
        _options: Record<string, never>,
        context: IAgentMiddlewareContext
    ): Promise<AgentMiddleware> {
        return {
            name: KNOWLEDGEBASE_WRITER_MIDDLEWARE,
            tools: [this.createWriteTool(context)]
        }
    }

    private createWriteTool(context: IAgentMiddlewareContext) {
        const schema = baseSchema.extend({
            knowledgebaseId: z
                .string()
                .optional()
                .describe('Required when the current agent is connected to multiple knowledgebases')
        })

        return tool(
            async (parameters, config) => {
                const input = this.resolveWriteInput(parameters)
                const xpertId = context.xpertId
                const agentKey = context.agentKey
                const knowledgebaseIds = context.knowledgebaseIds ?? []

                if (!xpertId || !agentKey) {
                    throw new BadRequestException(
                        'The current runtime does not include the agent context required for KB writes'
                    )
                }

                if (!knowledgebaseIds.length) {
                    throw new BadRequestException(`Agent '${agentKey}' has no connected knowledgebases`)
                }

                const targetKnowledgebaseId =
                    knowledgebaseIds.length === 1 ? knowledgebaseIds[0] : input.knowledgebaseId

                if (!targetKnowledgebaseId) {
                    throw new BadRequestException(
                        'knowledgebaseId is required when multiple knowledgebases are connected'
                    )
                }

                if (!knowledgebaseIds.includes(targetKnowledgebaseId)) {
                    throw new BadRequestException(
                        `Knowledgebase '${targetKnowledgebaseId}' is not connected to agent '${agentKey}'`
                    )
                }

                const runtimeContext = this.readRuntimeContext(config)
                const toolCallId = getToolCallIdFromConfig(config)
                const writeKey =
                    toolCallId ||
                    this.createFallbackWriteKey(
                        runtimeContext.executionId,
                        targetKnowledgebaseId,
                        input.title,
                        input.text
                    )

                return this.commandBus.execute(
                    new WriteAgentKnowledgeChunkCommand({
                        xpertId,
                        agentKey,
                        knowledgebaseIds,
                        knowledgebaseId: targetKnowledgebaseId,
                        text: input.text,
                        title: input.title,
                        metadata: input.metadata,
                        writeKey,
                        executionId: runtimeContext.executionId,
                        threadId: runtimeContext.threadId
                    })
                )
            },
            {
                name: WRITE_KNOWLEDGE_CHUNK_TOOL,
                description: 'Append a text chunk into one of the knowledgebases connected to the current agent.',
                schema
            }
        )
    }

    private readRuntimeContext(config: unknown) {
        if (!config || typeof config !== 'object' || !('configurable' in config)) {
            return {}
        }

        const configurable = config.configurable
        if (!configurable || typeof configurable !== 'object') {
            return {}
        }

        const executionId =
            'executionId' in configurable && typeof configurable.executionId === 'string'
                ? configurable.executionId
                : undefined
        const threadId =
            'thread_id' in configurable && typeof configurable.thread_id === 'string'
                ? configurable.thread_id
                : undefined

        return {
            executionId,
            threadId
        }
    }

    private createFallbackWriteKey(
        executionId: string | undefined,
        knowledgebaseId: string,
        title: string | undefined,
        text: string
    ) {
        const hash = createHash('sha1')
            .update([executionId ?? 'preview', knowledgebaseId, title ?? '', text].join('\n'))
            .digest('hex')

        return executionId ? `${executionId}:${hash}` : `preview:${hash}`
    }

    private resolveWriteInput(parameters: unknown): TMultiKnowledgebaseWriteInput {
        if (this.isMultiKnowledgebaseWriteInput(parameters) || this.isBaseWriteInput(parameters)) {
            return parameters
        }

        throw new Error('Invalid write_knowledge_chunk parameters')
    }

    private isBaseWriteInput(value: unknown): value is TBaseWriteInput {
        if (!value || typeof value !== 'object') {
            return false
        }

        if (!('text' in value) || typeof value.text !== 'string' || !value.text.length) {
            return false
        }

        if ('title' in value && value.title !== undefined && typeof value.title !== 'string') {
            return false
        }

        if ('metadata' in value && value.metadata !== undefined && !this.isMetadataObject(value.metadata)) {
            return false
        }

        return true
    }

    private isMultiKnowledgebaseWriteInput(value: unknown): value is TMultiKnowledgebaseWriteInput {
        return (
            this.isBaseWriteInput(value) &&
            'knowledgebaseId' in value &&
            typeof value.knowledgebaseId === 'string' &&
            value.knowledgebaseId.length > 0
        )
    }

    private isMetadataObject(value: unknown): value is TAgentKnowledgeChunkInputMetadata {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            return false
        }

        return Object.values(value).every((item) => this.isJsonValue(item))
    }

    private isJsonValue(value: unknown): value is JsonValue {
        if (value === null) {
            return true
        }

        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            return true
        }

        if (Array.isArray(value)) {
            return value.every((item) => this.isJsonValue(item))
        }

        if (typeof value === 'object') {
            return Object.values(value).every((item) => this.isJsonValue(item))
        }

        return false
    }
}
