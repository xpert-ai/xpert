import { z } from 'zod'

// Private View payload. Never expose a LangChain event, state or checkpoint directly.
export const factsSchema = z.record(z.union([z.number().finite(), z.boolean(), z.string().max(80)]))
export type Facts = z.infer<typeof factsSchema>
export const traceEventSchema = z.object({
    at: z.number().int().nonnegative(),
    id: z.string().min(1),
    parent: z.string().optional(),
    executionId: z.string(),
    segment: z.string(),
    kind: z.enum(['graph', 'node', 'tool', 'model', 'checkpoint']),
    phase: z.enum(['start', 'first', 'success', 'error', 'waiting', 'cancelled']),
    name: z.string(),
    step: z.number().optional(),
    namespace: z.string().optional(),
    triggers: z.array(z.string()).optional(),
    tokens: z.number().nonnegative().optional(),
    error: z.string().optional(),
    facts: factsSchema.optional()
})
export type TraceEvent = z.infer<typeof traceEventSchema>
export const tracePageSchema = z.object({
    access: z.boolean(),
    armed: z.boolean(),
    events: z.array(traceEventSchema),
    cursor: z.number().int(),
    more: z.boolean(),
    gap: z.boolean(),
    reset: z.boolean().optional(),
    unavailable: z.boolean().optional(),
    timings: z.array(z.object({ id: z.string(), start: z.number(), end: z.number().optional() })).optional()
})
export type TracePage = z.infer<typeof tracePageSchema>
const scope = z.object({
    conversationId: z.string().uuid(),
    threadId: z.string().min(1).max(100),
    projectId: z.string().uuid().nullable()
})
export const traceQuerySchema = scope
    .extend({
        operation: z.enum(['traceSnapshot', 'traceChanges', 'traceDetail', 'traceStateDiff']),
        messageId: z.string().uuid(),
        cursor: z.number().int().min(0).max(20000).default(0),
        indices: z.array(z.number().int().min(0).max(19999)).max(4).optional()
    })
    .strict()
export const targetSchema = scope
    .omit({ threadId: true })
    .extend({
        operation: z.literal('trailTarget'),
        threadId: z.string().min(1).max(100).optional()
    })
    .strict()
export const targetResultSchema = z.object({
    threadId: z.string(),
    messageId: z.string().optional(),
    access: z.boolean(),
    armed: z.boolean(),
    waiting: z.boolean()
})
export const captureSchema = scope.extend({ type: z.literal('traceCapture'), enabled: z.boolean() }).strict()
export type Capture = z.infer<typeof captureSchema>
export type TraceQuery = z.infer<typeof traceQuerySchema>
export type TraceTarget = z.infer<typeof targetSchema>
