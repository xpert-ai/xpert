import { z } from 'zod/v3'

export const OUTBOX_FEATURE = 'platform.agent-outbox'
export const OUTBOX_KIND_PREFIX = 'assistant.outbox.'
export const outboxKind = (id: string) => OUTBOX_KIND_PREFIX + id
export const uuid = z.string().uuid()
const line = (max: number) =>
    z
        .string()
        .trim()
        .min(1)
        .max(max)
        .regex(/^[^\p{Cc}\u2028\u2029]+$/u)
export const notificationKey = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/)
export const typeKey = notificationKey.refine((key) => key !== 'self')
export const projectRole = z.enum(['owner', 'manager', 'editor', 'member'])
export const ruleScope = z.enum(['organization', 'both', 'project'])
const selectors = [
    z.object({ kind: z.literal('user'), id: uuid }).strict(),
    z.object({ kind: z.literal('group'), id: uuid }).strict(),
    z.object({ kind: z.literal('role'), id: uuid }).strict(),
    z.object({ kind: z.literal('project_members') }).strict(),
    z.object({ kind: z.literal('project_role'), role: projectRole }).strict()
] as const
export const audience = z.discriminatedUnion('kind', selectors)
export const destination = z.discriminatedUnion('kind', [z.object({ kind: z.literal('self') }).strict(), ...selectors])
export type Destination = z.output<typeof destination>
export function isProjectTarget(target: Destination) {
    return target.kind === 'project_members' || target.kind === 'project_role'
}
// null means the recipient's own channels, never permission to override a personal opt-out.
export const channel = z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)
const ruleFields = z
    .object({
        name: line(60),
        description: line(240),
        triggers: z.array(audience).max(50),
        recipients: z
            .array(z.object({ target: destination, channels: z.array(channel).min(1).max(20).nullable() }).strict())
            .max(50),
        content: z.enum(['notice', 'authorized']),
        notice: line(140),
        maxRecipients: z.number().int().min(1).max(100),
        perHour: z.number().int().min(1).max(60)
    })
    .strict()
// Read first-phase drafts, live rules and audit snapshots without rewriting their revisions.
export const ruleSchema = z
    .union([
        ruleFields.extend({ scope: ruleScope }),
        ruleFields.extend({ allowProjects: z.boolean() }).transform(({ allowProjects, ...fields }) => ({
            ...fields,
            scope: allowProjects ? ('both' as const) : ('organization' as const)
        }))
    ])
    .refine(
        (rule) =>
            rule.scope === 'project' ||
            (!rule.triggers.some(isProjectTarget) && !rule.recipients.some((row) => isProjectTarget(row.target)))
    )
export type OutboxRule = z.output<typeof ruleSchema>
export const outboxRouteSchema = z
    .object({
        sendId: uuid,
        rows: z.array(z.number().int().nonnegative()).max(50)
    })
    .strict()
export type OutboxRoute = z.output<typeof outboxRouteSchema>
export const outboxMutation = z
    .object({
        key: typeKey,
        version: z.number().int().nonnegative(),
        previewProjectId: uuid.optional(),
        rule: ruleSchema.optional()
    })
    .strict()
export const outboxQuery = z
    .object({
        section: z.enum(['home', 'types', 'history', 'records', 'receipt', 'directory', 'projects']).default('home'),
        status: z.enum(['pending', 'success', 'unknown', 'failed', 'partial', 'cancelled']).optional(),
        typeId: uuid.optional(),
        id: uuid.optional(),
        search: z.string().max(100).optional(),
        cursor: z.string().max(180).optional(),
        state: z.enum(['active', 'disabled', 'draft', 'archived']).optional(),
        since: z.string().datetime().optional(),
        until: z.string().datetime().optional()
    })
    .strict()
export type OutboxQuery = z.output<typeof outboxQuery>
export const outboxActions = ['save', 'preview', 'publish', 'disable', 'archive', 'test', 'retry'] as const
export type OutboxAction = (typeof outboxActions)[number]
export const directoryEntry = z.object({ kind: z.enum(['user', 'group', 'role']), id: uuid, name: z.string() })
export type DirectoryEntry = z.infer<typeof directoryEntry>
