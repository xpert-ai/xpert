import { z } from 'zod'
import { traceQuerySchema } from '../../xpert-agent-execution/trace/trace.schema'

// The private view supplies an execution, never a storage namespace or a checkpoint thread.
export const checkpointQuerySchema = traceQuerySchema
    .omit({ operation: true, indices: true, cursor: true })
    .extend({
        operation: z.literal('traceCheckpoints'),
        executionId: z.string().uuid(),
        checkpointId: z.string().min(1).max(100).optional()
    })
    .strict()
export type CheckpointQuery = z.infer<typeof checkpointQuerySchema>

const checkpointMark = z.object({
    id: z.string(),
    at: z.number(),
    step: z.number().int().optional(),
    parent: z.string().optional()
})
export const checkpointIndexSchema = z.object({
    executionId: z.string(),
    namespace: z.string(),
    marks: z.array(checkpointMark),
    truncated: z.boolean()
})
export type CheckpointIndex = z.infer<typeof checkpointIndexSchema>
export type CheckpointMark = z.infer<typeof checkpointMark>

export const debugMessagesSchema = z.array(
    z.object({
        role: z.enum(['system', 'human', 'ai', 'tool', 'other']),
        id: z.string().optional(),
        name: z.string().optional(),
        content: z.string(),
        tool_call_id: z.string().optional(),
        tool_calls: z.array(z.object({ id: z.string().optional(), name: z.string(), args: z.unknown() })).optional(),
        usage_metadata: z
            .object({
                input_tokens: z.number().optional(),
                output_tokens: z.number().optional(),
                total_tokens: z.number().optional()
            })
            .optional()
    })
)
export type DebugMessage = z.infer<typeof debugMessagesSchema>[number]
export const checkpointDataSchema = z.object({
    executionId: z.string(),
    id: z.string(),
    values: z.record(z.unknown()),
    truncated: z.boolean()
})
export type CheckpointData = z.infer<typeof checkpointDataSchema>
