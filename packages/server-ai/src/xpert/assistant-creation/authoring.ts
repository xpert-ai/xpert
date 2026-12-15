import { Injectable, ForbiddenException } from '@nestjs/common'
import { tool } from '@langchain/core/tools'
import type { RunnableConfig } from '@langchain/core/runnables'
import { z } from 'zod'
import { AuthoringResources } from './authoring-resources.service'
import { CreationService, type Context, type CreationCall } from './creation.service'
import { AssistantDslService, edit } from './dsl.service'
import { target, verifyTarget } from './reference'
import { review } from './approval'
import { present } from './result'
import { reviewDigest } from './policy'
import { revision } from '../assistant-settings/settings.schema'
import { draftRevision } from '../shared/draft-revision'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import type { Xpert } from '../xpert.entity'
import { ChatMessageEventTypeEnum } from '@xpert-ai/contracts'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'

const ref = z.object({ targetRef: target }).strict()
const skills = ref.extend({
    userIntent: z.string().trim().min(1),
    skillName: z.string().optional(),
    skillMarkdown: z
        .string()
        .min(1)
        .max(64000)
        .refine((s) => !!s.trim()),
    reviewDigest
})
const remove = ref
    .extend({
        skillId: z.string().uuid().optional(),
        skillName: z.string().trim().min(1).max(128).optional(),
        reviewDigest
    })
    .refine(({ skillId, skillName }) => !!skillId || !!skillName, 'Select a workspace skill by ID or exact name.')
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
export type Scope = (config: RunnableConfig) => CreationCall

/**
 * Advanced tools share the creator's authorization and the Settings draft editor.
 * Keep target selection, resource permissions and approval checks separate when adding a write operation.
 */
@Injectable()
export class AuthoringTools {
    constructor(
        private readonly creation: CreationService,
        private readonly dsl: AssistantDslService,
        private readonly resources: AuthoringResources,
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
        /** Resolve the signed target under the current editor for every call, including resumed approvals. */
        const withTarget = <T>(
            input: z.output<typeof ref>,
            config: RunnableConfig,
            run: (ctx: Context, row: Xpert) => Promise<T>
        ) => {
            return this.creation.asEditor(scope(config), async (ctx) =>
                run(ctx, await this.resolve(ctx, input.targetRef))
            )
        }

        const catalog = (name: string, read: (row: Xpert) => unknown) =>
            tool((input, config) => withTarget(input, config, async (_, row) => read(row)), {
                name,
                description:
                    'Read the target workspace catalog using the targetRef from the creation receipt or options.',
                schema: ref
            })

        /** Bind the review to the exact resource, then check the target again before writing. */
        const change = (
            input: z.output<typeof ref> & { reviewDigest?: string },
            config: RunnableConfig,
            name: 'newSkill' | 'deleteSkill' | 'editPromptWorkflow',
            prepare: (workspaceId: string) => Promise<{
                args: object
                apply: () => Promise<{ operation: string; id?: string; key?: string; workspaceId: string }>
            }>
        ) =>
            withTarget(input, config, async (ctx, row) => {
                await this.spaces.assertCanManage(row.workspaceId)
                const { args, apply } = await prepare(row.workspaceId)
                const revision = draftRevision(row)
                const decision = await review(
                    ctx.origin,
                    name,
                    { ...args, target: row.id, workspace: row.workspaceId, revision },
                    input.reviewDigest
                )
                if (decision) return decision
                const current = await this.resolve(ctx, input.targetRef)
                if (current.workspaceId !== row.workspaceId || draftRevision(current) !== revision)
                    throw new ForbiddenException()
                await this.spaces.assertCanManage(current.workspaceId)
                const result = await apply()
                const { id, operation, workspaceId } = result
                const effect =
                    name === 'editPromptWorkflow'
                        ? {
                              name: 'refresh_prompt_workflows',
                              args: { workspaceId, operation, workflowId: id, key: result.key }
                          }
                        : { name: 'refresh_workspace_skills', args: { workspaceId, operation, skillId: id } }
                await dispatchCustomEvent(ChatMessageEventTypeEnum.ON_CLIENT_EFFECT, effect, config).catch(
                    () => undefined
                )
                return result
            })
        return [
            tool(
                (input, config) =>
                    withTarget(input, config, async (_, row) => ({
                        targetRef: input.targetRef,
                        assistantId: row.id,
                        ...this.dsl.read(row),
                        instructions:
                            'Keep existing keys and readonly items. Use new_1, new_2, etc. for new keys. Include position {x,y} on every node. Agent entity has title, prompt, description. Workflow entity has title and config with type if-else, answer, template, assigner, end or agent-workflow. Connect with {from,to,type: agent or edge}. Use new_1/caseId as the branch source, including else.'
                    })),
                {
                    name: 'getCurrentXpert',
                    description:
                        'Read a scoped editable YAML snapshot and its revision. Use the targetRef from options or the creation receipt.',
                    schema: ref
                }
            ),
            tool(
                (input, config) =>
                    withTarget(input, config, async (ctx, row) => {
                        const { targetRef, reviewDigest, ...body } = input
                        if (body.apply && !(await this.creation.createdHere(ctx, row.id))) {
                            const decision = await review(
                                ctx.origin,
                                'editXpert',
                                { target: row.id, revision: body.revision, dslYaml: body.dslYaml },
                                reviewDigest
                            )
                            if (decision) return decision
                        }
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
                    }),
                {
                    name: 'editXpert',
                    description:
                        'Validate the full YAML from getCurrentXpert. Fix diagnostics, then repeat with apply true and the same revision. For existing targets repeat with reviewDigest to request approval. Never publishes.',
                    schema: edit.extend({ targetRef: target, reviewDigest })
                }
            ),
            catalog('getAvailableAgentMiddlewares', () => this.resources.middlewares()),
            catalog('getAvailableCopilotModels', (row) => this.resources.models(row)),
            catalog('getAvailableToolsets', (row) => this.resources.listToolsets(row.workspaceId)),
            catalog('getAvailableKnowledgebases', (row) => this.resources.knowledgebases(row.workspaceId)),
            catalog('getAvailableSkills', (row) => this.resources.listSkills(row.workspaceId)),
            tool(
                (input, config) =>
                    change(input, config, 'newSkill', async (workspaceId) => {
                        const args = {
                            userIntent: input.userIntent,
                            skillName: input.skillName,
                            skillMarkdown: input.skillMarkdown
                        }
                        return { args, apply: () => this.resources.createSkill(workspaceId, args) }
                    }),
                {
                    name: 'newSkill',
                    description: 'Propose a workspace SKILL.md. Repeat with reviewDigest to ask for approval.',
                    schema: skills
                }
            ),
            tool(
                (input, config) =>
                    change(input, config, 'deleteSkill', async (workspaceId) => {
                        const skillId = input.skillId ?? (await this.resources.skillId(workspaceId, input.skillName))
                        return { args: { skillId }, apply: () => this.resources.deleteSkill(workspaceId, skillId) }
                    }),
                {
                    name: 'deleteSkill',
                    description: 'Propose removing a skill by ID or exact name. Repeat with reviewDigest for approval.',
                    schema: remove
                }
            ),
            tool(
                (input, config) =>
                    change(input, config, 'editPromptWorkflow', async (workspaceId) => {
                        const { targetRef, reviewDigest, key, delete: archive, ...fields } = input
                        const change = archive ? null : fields
                        return {
                            args: { key, change },
                            apply: () => this.resources.editWorkflow(workspaceId, key, change)
                        }
                    }),
                {
                    name: 'editPromptWorkflow',
                    description:
                        'Propose a workspace slash command using {{args}}. Repeat with reviewDigest for approval.',
                    schema: workflow
                }
            ),
            tool(
                (input, config) =>
                    withTarget(input, config, async (ctx, row) => {
                        await this.creation.publish(ctx, row.id, input.revision)
                        const latest = await this.resolve(ctx, input.targetRef)
                        return present(this.creation.summary(ctx, latest, 0), config)
                    }),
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
