import { projectSetupNewPreviewInputSchema, projectSetupCreateInputSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

// Human Project management routes also accept the fields edited by the project directory.
// Assistant-bound sessions continue using the shared, narrower setup schemas.
const details = z.object({
    description: z.string().trim().max(4000).optional(),
    managementMode: z.enum(['simple', 'advanced']).optional()
})
export type CreationDetails = z.output<typeof details>
export const creationPreview = projectSetupNewPreviewInputSchema.extend(details.shape)
export const creationInput = projectSetupCreateInputSchema.extend(details.shape)
export const creationOptions = projectSetupNewPreviewInputSchema.pick({ projectType: true })
