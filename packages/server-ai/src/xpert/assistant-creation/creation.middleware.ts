import { AuthoringTools, advancedNames } from './authoring'
import { present } from './result'
import { tool } from '@langchain/core/tools'
import type { RunnableConfig } from '@langchain/core/runnables'
import { Injectable } from '@nestjs/common'
import type { TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import {
    AgentMiddlewareStrategy,
    type IAgentMiddlewareStrategy,
    type IAgentMiddlewareContext,
    type AgentMiddleware
} from '@xpert-ai/plugin-sdk'
import { builtinIcon } from '../../shared/icons/builtin-icons'
import type { ConversationMiddlewareContext } from '../../chat-conversation/conversation-turn'
import { isCreationRoot } from './actor'
import { CREATION, policy, lookup, createInput, receiptInput } from './policy'
import { label, description } from './creation.capability'
import { CreationService } from './creation.service'

const names = ['get_assistant_creation_options', 'create_assistant', 'get_assistant_creation']

/**
 * Expose creation tools only on the primary graph entry. Resolve the caller at invocation time
 * so a compiled middleware instance cannot carry a previous request's permissions.
 */
@Injectable()
@AgentMiddlewareStrategy(CREATION)
export class CreationMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: CREATION,
        icon: { type: 'svg', value: builtinIcon('agent') },
        label,
        description,
        configSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                mode: {
                    type: 'string',
                    enum: ['simple', 'advanced'],
                    default: 'simple',
                    title: { en_US: 'Mode', zh_Hans: '模式' }
                },
                autonomous: {
                    type: 'boolean',
                    default: false,
                    title: { en_US: 'Decide when to create', zh_Hans: '自主决定创建' }
                },
                personalPublish: {
                    type: 'boolean',
                    default: false,
                    title: { en_US: 'Publish private assistants', zh_Hans: '发布个人助手' }
                }
            }
        }
    }
    constructor(
        private readonly service: CreationService,
        private readonly advanced: AuthoringTools
    ) {}

    /** Keep discovery and the tools installed by createMiddleware aligned for each mode. */
    getToolNames(options?: unknown) {
        return policy.parse(options ?? {}).mode === 'advanced' ? [...names, ...advancedNames] : names
    }

    /** Capture the host scope here and take the live execution ID from each tool invocation. */
    createMiddleware(options: unknown, ctx: IAgentMiddlewareContext & ConversationMiddlewareContext): AgentMiddleware {
        const settings = policy.parse(options ?? {})
        if (!isCreationRoot(ctx)) return { name: CREATION }
        const scope = (config: RunnableConfig) => ({
            host: ctx,
            executionId: config.configurable?.executionId,
            settings
        })
        return {
            name: CREATION,
            tools: [
                ...(settings.mode === 'advanced' ? this.advanced.tools(scope) : []),
                tool(
                    (input, config) => this.service.asEditor(scope(config), (ctx) => this.service.options(ctx, input)),
                    {
                        name: names[0],
                        description:
                            'Read allowed models, reusable assistants and creation policy. For defaults pass {"page":1}. Omit unused fields and creation arguments. No writes.',
                        schema: lookup
                    }
                ),
                tool(
                    (input, config) =>
                        present(
                            this.service.asEditor(scope(config), (ctx) => this.service.create(ctx, input)),
                            config
                        ),
                    {
                        name: names[1],
                        description:
                            (settings.autonomous
                                ? 'Create reusable assistants for recurring tasks.'
                                : 'Only create when the user explicitly asks.') +
                            ' Select recommended or an exact model id. Default is draft. One item per assistant, numbered from 1. Managed templates keep their original instructions. For review-required, repeat the same call with reviewDigest for human approval. Return the receipt and links.',
                        schema: createInput
                    }
                ),
                tool(
                    (input, config) =>
                        present(
                            this.service.asEditor(scope(config), (ctx) =>
                                this.service.get(
                                    ctx,
                                    input.receipt,
                                    input.retry,
                                    input.reviewDigest,
                                    input.addCollaborator
                                )
                            ),
                            config
                        ),
                    {
                        name: names[2],
                        description:
                            'Check this thread’s receipt. Open chat for a user trial. Set addCollaborator only to propose a reviewed collaboration draft. Set retry only for explicit recovery. Repeat with returned reviewDigest to request approval.',
                        schema: receiptInput
                    }
                )
            ]
        }
    }
}
