import { registerManagedSkillSchema, skillPackagePathSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

export { registerManagedSkillSchema }
export const managedSkillIdSchema = z.string().uuid()
export const skillReadFileSchema = z
    .object({
        skillId: managedSkillIdSchema,
        path: skillPackagePathSchema,
        expectedRevision: z.number().int().positive()
    })
    .strict()
export const managedSkillCatalogSchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20),
        search: z.string().trim().max(200).default('')
    })
    .strict()
export type ManagedSkillCatalogQuery = z.output<typeof managedSkillCatalogSchema>

export const skillRequestPageSchema = z
    .object({
        page: z.coerce.number().int().positive().default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20)
    })
    .strict()
