import { z } from 'zod/v3'

export const applicationAssistantsQuery = z.object({ xpertId: z.string().uuid() }).strict()

export type ApplicationAssistantsQuery = z.output<typeof applicationAssistantsQuery>
