import { z } from 'zod/v3'

export const projectDirectoryItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  updatedAt: z.string().datetime({ offset: true }).nullish(),
  description: z.string().nullish(),
  status: z.string().nullish(),
  applicationKey: z.string().nullish(),
  projectTypeKey: z.string().nullish(),
  projectTypeSnapshot: z.object({ title: z.string(), applicationTitle: z.string().optional() }).nullish()
})
export interface ProjectDirectoryItem {
  id: string
  name: string
  updatedAt?: string | null
  description?: string | null
  status?: string | null
  applicationKey?: string | null
  projectTypeKey?: string | null
  projectTypeSnapshot?: { title: string; applicationTitle?: string } | null
}
export const projectDirectoryPageSchema = z.object({
  items: z.array(projectDirectoryItemSchema),
  total: z.number().int().nonnegative()
})
