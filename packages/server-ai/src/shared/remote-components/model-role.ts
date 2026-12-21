import { z } from 'zod'
export const llmRole = z.enum(['primary', 'secondary', 'reasoning'])
export type Role = z.infer<typeof llmRole>
