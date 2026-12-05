import { z } from 'zod/v3'
import {
    projectPipelineWorkContextSchema,
    projectPipelineSubjectVersionSchema,
    projectPipelineOperationInputSchema,
    projectPipelineJsonSchema
} from '@xpert-ai/contracts'

export const projectStageContextSchema = z
    .object({
        actor: z
            .object({
                tenantId: z.string().uuid(),
                organizationId: z.string().uuid().nullable().optional(),
                userId: z.string().uuid()
            })
            .strict(),
        projectId: z.string().uuid(),
        work: projectPipelineWorkContextSchema,
        idempotencyKey: z.string(),
        subjects: z.array(projectPipelineSubjectVersionSchema).length(1),
        inputs: z.record(projectPipelineOperationInputSchema),
        context: projectPipelineJsonSchema,
        parameters: z.record(projectPipelineJsonSchema),
        executor: z
            .object({
                userId: z.string().uuid().optional(),
                xpertId: z.string().uuid(),
                workspaceId: z.string().uuid(),
                publishedVersion: z.string(),
                executionId: z.string().uuid(),
                conversationId: z.string().uuid()
            })
            .strict()
    })
    .strict()
export type ProjectStageContext = import('@xpert-ai/plugin-sdk').ProjectPipelineAssistantContext
/** The host builds with strictNullChecks=false; explicit output keeps validated required fields required. */
export function parseProjectStageContext(value: unknown): ProjectStageContext {
    return projectStageContextSchema.parse(value) as ProjectStageContext
}
