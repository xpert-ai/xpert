import { Injectable, ForbiddenException } from '@nestjs/common'
import { tool } from '@langchain/core/tools'
import type { RunnableConfig } from '@langchain/core/runnables'
import { z } from 'zod'
import { XpertAuthoringService } from '../middlewares/xpert-authoring.service'
import { CreationService, type Context } from './creation.service'
import { AssistantDslService, edit } from './dsl.service'
import { target, verifyTarget } from './reference'
import { review } from './approval'
import { present } from './result'
import { choice, reviewDigest } from './policy'
import { revision } from '../assistant-settings/settings.schema'
import { draftRevision } from '../shared/draft-revision'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import type { AuthoringAssistantRequestContext } from '../middlewares/xpert-authoring.types'
import { ChatMessageEventTypeEnum } from '@xpert-ai/contracts'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'

const ref = z.object({ targetRef: target }).strict()
const create = choice
    .extend({
        templateId: choice.shape.template,
        userIntent: z.string().min(1).max(12000),
        xpertName: z.string().max(120).optional(),
        model: z.string().optional(),
        item: z.number().int().min(1).max(5).optional(),
        reviewDigest
    })
    .strict()
const skills = ref.extend({
    userIntent: z.string().min(1),
    skillName: z.string().optional(),
    skillMarkdown: z.string().max(64000),
    reviewDigest
})
const remove = ref.extend({
    skillId: z.string().uuid().optional(),
    skillName: z.string().max(128).optional(),
    reviewDigest
})
const workflow = ref.extend({
    key: z.string().min(1),
    delete: z.boolean().optional(),
    label: z.string().optional(),
    description: z.string().optional(),
    category: z.string().optional(),
    aliases: z.array(z.string()).optional(),
    argsHint: z.string().optional(),
    template: z.string().max(32000).optional(),
    tags: z.array(z.string()).optional(),
    visibility: z.enum(['private', 'team']).optional(),
    reviewDigest
})

/** Names used for tool discovery. Update this list when adding or renaming an advanced tool. */
export const advancedNames = [
    'newXpert',
    'getCurrentXpert',
    'editXpert',
    'getAvailableAgentMiddlewares',
    'getAvailableCopilotModels',
    'getAvailableToolsets',
    'getAvailableKnowledgebases',
    'getAvailableSkills',
    'newSkill',
    'deleteSkill',
    'editPromptWorkflow',
    'publish_assistant'
]

/** Resolve the active tool call from its runtime configuration on every invocation. */
export type Scope = (config: RunnableConfig) => Context

/**
 * Advanced tools share the creator's authorization and the Settings draft editor.
 * Keep target selection, resource permissions and approval checks separate when adding a write operation.
 */
@Injectable()
export class AuthoringTools {
    constructor(
        private readonly creation: CreationService,
        private readonly dsl: AssistantDslService,
        private readonly legacy: XpertAuthoringService,
        private readonly spaces: XpertWorkspaceAccessService
    ) {}

    /** Verify the thread-bound reference, then reload the target with current authoring permissions. */
    async resolve(context: Context, targetRef: string) {
        if (context.settings.mode !== 'advanced') throw new ForbiddenException()
        return this.creation.target(context, verifyTarget(context.origin, targetRef))
    }

    /**
     * Build tools for one middleware instance. Resolve the target inside each call to avoid reusing stale access.
     */
    tools(scope: Scope) {
        const load = (input: z.output<typeof ref>, config: RunnableConfig) =>
            this.resolve(scope(config), input.targetRef)
        const catalog = (name: string, read: (ctx: AuthoringAssistantRequestContext) => Promise<unknown>) =>
            tool(
                async (input, config) => {
                    const row = await load(input, config)
                    return read({ workspaceId: row.workspaceId, targetXpertId: row.id })
                },
                {
                    name,
                    description:
                        'Read the current target workspace catalog. Use its targetRef from the creation receipt or options.',
                    schema: ref
                }
            )
        const change = async (
            input: { targetRef?: string; reviewDigest?: string },
            config: RunnableConfig,
            name: string,
            write: (ctx: AuthoringAssistantRequestContext) => Promise<{ status: string }>
        ) => {
            const ctx = scope(config)
            const row = await this.resolve(ctx, input.targetRef)
            await this.spaces.assertCanManage(row.workspaceId)
            const { reviewDigest, ...args } = input
            const decision = await review(
                ctx.origin,
                name,
                { ...args, workspace: row.workspaceId, revision: draftRevision(row) },
                reviewDigest
            )
            if (decision) return decision
            const current = await this.resolve(scope(config), input.targetRef)
            if (current.workspaceId !== row.workspaceId || draftRevision(current) !== draftRevision(row))
                throw new ForbiddenException()
            await this.spaces.assertCanManage(current.workspaceId)
            const result = await write({ workspaceId: current.workspaceId, targetXpertId: current.id })
            if (result.status === 'applied')
                await dispatchCustomEvent(
                    ChatMessageEventTypeEnum.ON_CLIENT_EFFECT,
                    {
                        name: name === 'editPromptWorkflow' ? 'refresh_prompt_workflows' : 'refresh_workspace_skills',
                        args: { workspaceId: current.workspaceId }
                    },
                    config
                ).catch(() => undefined)
            return result
        }
        return [
            tool(
                (input, config) =>
                    present(
                        this.creation.create(scope(config), {
                            title: input.xpertName || input.userIntent.slice(0, 60),
                            instructions: input.userIntent,
                            template: input.templateId ?? input.template,
                            model: input.model,
                            capabilities: input.capabilities,
                            destination: input.destination,
                            item: input.item,
                            reviewDigest: input.reviewDigest,
                            requestedOutcome: 'draft'
                        }),
                        config
                    ),
                {
                    name: 'newXpert',
                    description:
                        'Create one unpublished assistant. Continue with getCurrentXpert and editXpert for orchestration.',
                    schema: create
                }
            ),
            tool(
                async (input, config) => {
                    const row = await load(input, config)
                    return {
                        targetRef: input.targetRef,
                        xpertId: row.id,
                        ...this.dsl.read(row),
                        instructions:
                            'Keep existing keys. New nodes use new_1, new_2 etc. Agent entity has title, prompt, description. Workflow entity has title and config with type if-else, answer, template, assigner, end or agent-workflow. All nodes require position {x,y}. Connect with {from,to,type: agent or edge}. Use from: new_1/caseId for branches, including else. Preserve readonly items.'
                    }
                },
                {
                    name: 'getCurrentXpert',
                    description:
                        'Read a scoped editable YAML snapshot and exact revision. Use targetRef from options or receipt.',
                    schema: ref
                }
            ),
            tool(
                async (input, config) => {
                    const row = await load(input, config)
                    const { targetRef, ...body } = input
                    const result = await this.dsl.edit(row, body)
                    const output = {
                        ...result,
                        targetRef,
                        assistantId: row.id,
                        title: row.title,
                        outcome: 'draft',
                        settings: '/chat/assistant-settings/' + row.id
                    }
                    return result.applied ? present(Promise.resolve(output), config) : output
                },
                {
                    name: 'editXpert',
                    description:
                        'Validate full YAML from getCurrentXpert. Fix diagnostics, then repeat with apply true and the same revision. Never publishes.',
                    schema: edit.extend({ targetRef: target })
                }
            ),
            catalog('getAvailableAgentMiddlewares', (c) => this.legacy.getAvailableAgentMiddlewaresFromContext(c)),
            catalog('getAvailableCopilotModels', (c) => this.legacy.getAvailableCopilotModelsFromContext(c)),
            catalog('getAvailableToolsets', (c) => this.legacy.getAvailableToolsetsFromContext(c)),
            catalog('getAvailableKnowledgebases', (c) => this.legacy.getAvailableKnowledgebasesFromContext(c)),
            catalog('getAvailableSkills', (c) => this.legacy.getAvailableSkillsFromContext(c)),
            tool(
                (input, config) =>
                    change(input, config, 'newSkill', (c) =>
                        this.legacy.newSkillFromContext(c, {
                            userIntent: input.userIntent,
                            skillMarkdown: input.skillMarkdown,
                            skillName: input.skillName
                        })
                    ),
                {
                    name: 'newSkill',
                    description: 'Propose a workspace SKILL.md. Repeat with reviewDigest to ask for approval.',
                    schema: skills
                }
            ),
            tool(
                (input, config) =>
                    change(input, config, 'deleteSkill', (c) =>
                        this.legacy.deleteSkillFromContext(c, { skillId: input.skillId, skillName: input.skillName })
                    ),
                {
                    name: 'deleteSkill',
                    description: 'Propose removing a workspace skill. Repeat with reviewDigest for approval.',
                    schema: remove
                }
            ),
            tool(
                (input, config) =>
                    change(input, config, 'editPromptWorkflow', (c) =>
                        this.legacy.editPromptWorkflowFromContext(c, { ...input, key: input.key })
                    ),
                {
                    name: 'editPromptWorkflow',
                    description:
                        'Propose a workspace slash command using {{args}}. Repeat with reviewDigest for approval.',
                    schema: workflow
                }
            ),
            tool(
                async (input, config) => {
                    const ctx = scope(config),
                        row = await this.resolve(ctx, input.targetRef)
                    await this.creation.publish(ctx, row.id, input.revision)
                    const latest = await this.resolve(scope(config), input.targetRef)
                    return present(this.creation.summary(ctx, latest, 0), config)
                },
                {
                    name: 'publish_assistant',
                    description:
                        'Publish the exact reviewed private revision when authorized. Requires personal publication policy.',
                    schema: ref.extend({ revision })
                }
            )
        ]
    }
}
