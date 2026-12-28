import { z } from 'zod/v3'

const nonEmptyString = z.string().trim().min(1)
const projectId = z.string().uuid().optional()

export const workspaceSkillRefSchema = z
    .object({
        id: z.string().trim().min(1).max(200).optional(),
        skillIndexId: z.string().trim().min(1).max(200).optional(),
        name: z.string().trim().min(1).max(200).optional(),
        displayName: z.string().trim().min(1).max(300).optional(),
        packagePath: z.string().trim().min(1).max(500).optional()
    })
    .strict()
    .refine((value) => Object.values(value).some(Boolean), {
        message: 'Provide at least one skill reference field.'
    })

export const workspaceSkillsCatalogInputSchema = z
    .object({
        projectId,
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional()
    })
    .strict()

export const workspaceSkillInspectInputSchema = z
    .object({
        projectId,
        skillRef: workspaceSkillRefSchema,
        expectedRevision: nonEmptyString.max(128).optional()
    })
    .strict()

export const workspaceSkillReadFileInputSchema = z
    .object({
        projectId,
        skillRef: workspaceSkillRefSchema,
        path: nonEmptyString.max(500),
        expectedRevision: nonEmptyString.max(128).optional()
    })
    .strict()

export const workspaceSkillInstallPreviewInputSchema = z
    .object({
        projectId,
        indexId: nonEmptyString.max(200),
        expectedRevision: nonEmptyString.max(128).optional()
    })
    .strict()

export const workspaceSkillInstallInputSchema = z
    .object({
        projectId,
        indexId: nonEmptyString.max(200),
        expectedRevision: nonEmptyString.max(128),
        confirmed: z.literal(true)
    })
    .strict()

export type WorkspaceSkillRefInput = z.infer<typeof workspaceSkillRefSchema>
export type WorkspaceSkillsCatalogInput = z.infer<typeof workspaceSkillsCatalogInputSchema>
export type WorkspaceSkillInspectInput = z.infer<typeof workspaceSkillInspectInputSchema>
export type WorkspaceSkillReadFileInput = z.infer<typeof workspaceSkillReadFileInputSchema>
export type WorkspaceSkillInstallPreviewInput = z.infer<typeof workspaceSkillInstallPreviewInputSchema>
export type WorkspaceSkillInstallInput = z.infer<typeof workspaceSkillInstallInputSchema>
