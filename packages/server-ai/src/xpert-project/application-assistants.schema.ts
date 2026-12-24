import { z } from 'zod/v3'

export const applicationAssistantsQuery = z.object({ xpertId: z.string().uuid() }).strict()

export type ApplicationAssistantsQuery = z.output<typeof applicationAssistantsQuery>

export const createApplicationProjectSchema = z
    .object({
        xpertId: z.string().uuid(),
        name: z.string().max(240).trim().min(1).max(120)
    })
    .strict()

export type CreateApplicationProjectInput = z.output<typeof createApplicationProjectSchema>
