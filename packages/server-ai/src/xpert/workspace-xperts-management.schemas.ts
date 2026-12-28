import { z } from 'zod/v3'

const nonEmpty = z.string().trim().min(1)
const projectId = z.string().uuid().optional()

export const workspaceXpertRefSchema = z
    .object({
        id: nonEmpty.max(200).optional(),
        name: nonEmpty.max(200).optional(),
        slug: nonEmpty.max(200).optional()
    })
    .strict()
    .refine((value) => Object.values(value).some(Boolean), {
        message: 'Provide an assistant id, name, or slug.'
    })

export const workspaceXpertsCatalogInputSchema = z
    .object({
        projectId,
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional()
    })
    .strict()

export const workspaceXpertInspectInputSchema = z
    .object({
        projectId,
        assistantId: nonEmpty.max(200).optional(),
        assistantRef: workspaceXpertRefSchema.optional(),
        expectedRevision: nonEmpty.max(128).optional()
    })
    .strict()
    .refine((value) => !!value.assistantId || !!value.assistantRef, {
        message: 'Provide assistantId or assistantRef.'
    })

export const workspaceXpertDiffInputSchema = z
    .object({
        projectId,
        assistantId: nonEmpty.max(200).optional(),
        assistantRef: workspaceXpertRefSchema.optional(),
        expectedRevision: nonEmpty.max(128).optional(),
        maxChanges: z.number().int().min(1).max(100).optional()
    })
    .strict()
    .refine((value) => !!value.assistantId || !!value.assistantRef, {
        message: 'Provide assistantId or assistantRef.'
    })

export const workspaceXpertUpdatePromptInputSchema = z
    .object({
        projectId,
        assistantId: nonEmpty.max(200).optional(),
        assistantRef: workspaceXpertRefSchema.optional(),
        prompt: z.string().max(50000),
        expectedRevision: nonEmpty.max(128),
        confirmed: z.literal(true)
    })
    .strict()
    .refine((value) => !!value.assistantId || !!value.assistantRef, {
        message: 'Provide assistantId or assistantRef.'
    })

export type WorkspaceXpertRefInput = z.infer<typeof workspaceXpertRefSchema>
export type WorkspaceXpertsCatalogInput = z.infer<typeof workspaceXpertsCatalogInputSchema>
export type WorkspaceXpertInspectInput = z.infer<typeof workspaceXpertInspectInputSchema>
export type WorkspaceXpertDiffInput = z.infer<typeof workspaceXpertDiffInputSchema>
export type WorkspaceXpertUpdatePromptInput = z.infer<typeof workspaceXpertUpdatePromptInputSchema>
