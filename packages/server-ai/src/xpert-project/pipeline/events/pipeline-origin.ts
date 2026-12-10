import { z } from 'zod/v3'

/** Host-captured routing identity. Credentials and user-supplied callback destinations are excluded. */
export const pipelineOriginSchema = z
    .object({
        userId: z.string().uuid(),
        credentialRef: z.string().uuid().optional(),
        assistant: z
            .object({
                xpertId: z.string().uuid(),
                agentKey: z.string().min(1),
                conversationId: z.string().uuid(),
                threadId: z.string().min(1).max(128),
                executionId: z.string().uuid(),
                startedAt: z.string().datetime()
            })
            .strict()
            .optional()
    })
    .strict()
export type PipelineOrigin = z.output<typeof pipelineOriginSchema>
