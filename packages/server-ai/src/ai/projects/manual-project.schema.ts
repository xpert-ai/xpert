import { projectSetupNewPreviewInputSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

const viewKey = z.string().trim().min(1).optional()
export const creationTeamQuery = z.object({ xpertId: z.string().uuid(), viewKey }).strict()
export const creationScope = z.object({ entryXpertId: z.string().uuid(), viewKey }).strict()
export const manualProjectSchema = z
    .object({
        name: z.string().max(240).trim().min(1).max(120),
        projectType: projectSetupNewPreviewInputSchema.shape.projectType,
        xpertIds: z.array(z.string().uuid()).nonempty()
    })
    .strict()

export type CreationTeamQuery = z.output<typeof creationTeamQuery>
export type ManualProjectInput = z.output<typeof manualProjectSchema>
