import { stepOf } from '../assistant-settings/orchestration/workflow-projection'
import { isSettingsMiddleware } from '../assistant-settings/settings-middleware.utils'
import { BadRequestException } from '@nestjs/common'
import { WorkflowNodeTypeEnum, type TXpertTeamDraft, type IXpertWorkspace } from '@xpert-ai/contracts'
import { z } from 'zod'
import { BLANK_ASSISTANT_TEMPLATE_ID } from '../../xpert-template/capabilities/blank-assistant-template'
import { PLAN_MODE_CAPABILITY, PLAN_MODE_MIDDLEWARE } from '../../xpert-middleware/plan-mode/constants'
import { REQUEST_USER_INPUT_MIDDLEWARE_NAME } from '../../xpert-middleware/request-user-input/constants'

export const CREATION = 'assistant-creation'
export const policy = z
    .object({
        mode: z.enum(['simple', 'advanced']).default('simple'),
        autonomous: z.boolean().default(false),
        personalPublish: z.boolean().default(false)
    })
    .strict()

/**
 * Validated settings for the creator. Autonomous mode guides when to propose creation.
 * Personal publication has its own opt-in and still requires workspace and graph checks.
 */
export type CreationPolicy = z.output<typeof policy>

/** Find the creation middleware connected to the primary agent, ignoring detached nodes. */
export function creationNode(draft: TXpertTeamDraft) {
    for (const node of draft.nodes) {
        if (
            isSettingsMiddleware(node) &&
            node.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
            'provider' in node.entity &&
            node.entity.provider === CREATION &&
            draft.connections.some(
                (edge) =>
                    edge.type === 'workflow' &&
                    edge.from === draft.team.agent?.key &&
                    edge.to.split('/')[0] === node.key
            )
        )
            return node.entity
    }
}

/**
 * Update an enabled draft in place. Mirror the options in the capability snapshot so later edits see the same policy.
 */
export function configure(draft: TXpertTeamDraft, settings: CreationPolicy) {
    const node = creationNode(draft)
    if (!node) throw new BadRequestException('Assistant creation is disabled')
    node.options = policy.parse(settings)
    const contribution = draft.team.options?.assistantCapabilities?.nodes?.find((change) => change.key === node.key)
    if (contribution && isSettingsMiddleware(contribution.after))
        contribution.after.entity.options = structuredClone(node.options)
}

const text = z
    .string()
    .trim()
    .min(1)
    .max(12000)
    .refine(
        (s) =>
            !/(?:-----BEGIN [^\n]*PRIVATE KEY|\bBearer\s+\S+|\bsk-[\w-]{16,}|(?:password|api[_-]?key|secret|token)\s*[:=]\s*\S+)/i.test(
                s
            ),
        'Remove credentials'
    )

/** Template IDs offered by the creation tools. Keep the catalog and input schema in sync. */
export const managedTemplates = [BLANK_ASSISTANT_TEMPLATE_ID, 'de56c3f5-2951-4faa-8229-2f19c1d43315'] as const

/** Identifies the exact proposal shown for review. Only a human decision can approve it. */
export const reviewDigest = z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()

/** Shared selection fields for both the options preview and the installation request. */
export const creationCapabilities = ['request-user-input', PLAN_MODE_CAPABILITY] as const
export const choice = z
    .object({
        template: z.enum(managedTemplates).optional(),
        destination: z.union([z.literal('personal'), z.string().uuid()]).optional(),
        capabilities: z
            .array(z.enum(creationCapabilities))
            .max(creationCapabilities.length)
            .refine((keys) => new Set(keys).size === keys.length)
            .optional()
    })
    .strict()
export const createInput = choice
    .extend({
        title: z.string().trim().min(1).max(120).pipe(text),
        description: z.string().max(1000).pipe(text).optional(),
        reviewDigest,
        instructions: text,
        model: z.string().min(1).max(1500).optional(),
        item: z
            .number()
            .int()
            .min(1)
            .max(5)
            .optional()
            .describe('Stable ordinal in this user turn, starting at 1. Reuse on retry.'),
        requestedOutcome: z.enum(['draft', 'ready']).optional()
    })
    .strict()

/**
 * One assistant per input. The host supplies the user, execution and message IDs independently of model arguments.
 */
export type CreateInput = z.input<typeof createInput>
export const lookup = choice
    .extend({ search: z.string().trim().max(100).optional(), page: z.number().int().min(1).max(100).optional() })
    .strict()

/** Lookup by installation receipt. The service verifies the issuing thread before returning any result. */
export const receiptInput = z
    .object({
        receipt: z.string().uuid(),
        addCollaborator: z.boolean().optional(),
        retry: z.boolean().optional(),
        reviewDigest
    })
    .strict()

/** Check for a private default workspace owned by the user. Missing membership data fails this check. */
export function privateSpace(w: IXpertWorkspace, userId: string) {
    return (
        w.ownerId === userId &&
        w.settings?.system?.kind === 'user-default' &&
        w.settings.system.userId === userId &&
        (!w.status || w.status === 'active') &&
        (w.settings.access?.visibility ?? 'private') === 'private' &&
        Array.isArray(w.members) &&
        !w.members.length
    )
}

/**
 * Check which draft features the creation flow can handle automatically. Extending the allowlist
 * requires reviewing the resources and actions a published assistant would gain.
 */
export function safeGraph(draft: TXpertTeamDraft) {
    const { team, nodes } = draft
    return (
        nodes.length > 0 &&
        nodes.some((n) => n.type === 'agent' && n.key === team.agent?.key) &&
        !team.toolsets?.length &&
        !team.knowledgebases?.length &&
        !team.features?.sandbox?.enabled &&
        nodes.every((n) =>
            n.type === 'agent'
                ? !n.entity.toolsetIds?.length &&
                  !n.entity.knowledgebaseIds?.length &&
                  !n.entity.collaborators?.length &&
                  !n.entity.options?.hidden
                : n.type === 'workflow' &&
                    ['if-else', 'answer', 'end', 'template', 'assigner', 'agent-workflow'].includes(n.entity.type)
                  ? !!stepOf(n)?.config
                  : isSettingsMiddleware(n) &&
                    n.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
                    'provider' in n.entity &&
                    (n.entity.provider === REQUEST_USER_INPUT_MIDDLEWARE_NAME ||
                        n.entity.provider === PLAN_MODE_MIDDLEWARE) &&
                    !Object.keys(n.entity.options ?? {}).length
        )
    )
}
