import { projectSetupNewPreviewInputSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

export const applicationAssistantsQuery = z.object({ xpertId: z.string().uuid() }).strict()

export type ApplicationAssistantsQuery = z.output<typeof applicationAssistantsQuery>

export const createApplicationProjectSchema = z
    .object({
        xpertId: z.string().uuid(),
        xpertIds: z.array(z.string().uuid()).nonempty().optional(),
        // The composer selects a type. Existing Workbench views are bound to the entry Assistant.
        projectType: projectSetupNewPreviewInputSchema.shape.projectType.optional(),
        name: z.string().max(240).trim().min(1).max(120)
    })
    .strict()

export type CreateApplicationProjectInput = z.output<typeof createApplicationProjectSchema>
