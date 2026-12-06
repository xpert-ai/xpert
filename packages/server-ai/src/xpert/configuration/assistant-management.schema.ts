import { z } from 'zod/v3'

export const assistantManagementInputSchema = z.object({}).strict()
export type AssistantManagementInput = z.output<typeof assistantManagementInputSchema>
