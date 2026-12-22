import { z } from 'zod/v3'
import { agentToolSchema } from '@xpert-ai/plugin-sdk'

const taskResultReadParameters = z
    .object({
        taskId: z.string().uuid(),
        executionId: z.string().uuid(),
        source: z.enum(['report', 'prompt']).optional(),
        expectedRevision: z.number().int().nonnegative().optional(),
        offset: z.number().int().nonnegative().default(0),
        limit: z.number().int().min(1).max(12000).default(6000)
    })
    .strict()

export type TaskResultRead = z.output<typeof taskResultReadParameters>

function requireReportRevision(input: TaskResultRead, context: z.RefinementCtx) {
    if (input.source !== 'prompt' && input.expectedRevision === undefined)
        context.addIssue({
            code: 'custom',
            path: ['expectedRevision'],
            message: 'Report pages require the observed invocation revision'
        })
}

export const taskResultReadSchema = taskResultReadParameters.superRefine(requireReportRevision)
export const taskResultReadToolSchema = agentToolSchema(taskResultReadParameters.shape).superRefine(
    requireReportRevision
)
