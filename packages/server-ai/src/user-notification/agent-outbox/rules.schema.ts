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
export const audience = z.object({ kind: z.enum(['user', 'group']), id: uuid }).strict()
export const destination = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('self') }).strict(),
    z.object({ kind: z.literal('user'), id: uuid }).strict(),
    z.object({ kind: z.literal('group'), id: uuid }).strict()
])
// null means the recipient's own channels, never permission to override a personal opt-out.
export const channel = z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)
export const ruleSchema = z
    .object({
        name: line(60),
        description: line(240),
        triggers: z.array(audience).max(50),
        recipients: z
            .array(z.object({ target: destination, channels: z.array(channel).min(1).max(20).nullable() }).strict())
            .max(50),
        allowProjects: z.boolean(),
        content: z.enum(['notice', 'authorized']),
        notice: line(140),
        maxRecipients: z.number().int().min(1).max(100),
        perHour: z.number().int().min(1).max(60)
    })
    .strict()
export type OutboxRule = z.output<typeof ruleSchema>
export type Destination = z.output<typeof destination>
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
        rule: ruleSchema.optional()
    })
    .strict()
export const outboxQuery = z
    .object({
        section: z.enum(['home', 'types', 'history', 'records', 'receipt', 'directory']).default('home'),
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
export const directoryEntry = z.object({ kind: z.enum(['user', 'group']), id: uuid, name: z.string() })
export type DirectoryEntry = z.infer<typeof directoryEntry>
