import { z } from 'zod/v3'

const nonEmpty = z.string().trim().min(1)
const projectId = z.string().uuid().optional()

export const workspaceKnowledgebaseRefSchema = z
    .object({
        id: z.string().uuid().optional(),
        name: nonEmpty.max(200).optional()
    })
    .strict()
    .refine((value) => Boolean(value.id || value.name), {
        message: 'Provide a knowledgebase id or exact knowledgebase name.'
    })

export const workspaceKnowledgebasesCatalogInputSchema = z
    .object({
        projectId,
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional()
    })
    .strict()

export const workspaceKnowledgebaseDocumentsInputSchema = z
    .object({
        projectId,
        knowledgebaseRef: workspaceKnowledgebaseRefSchema,
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional(),
        status: z
            .enum([
                'waiting',
                'validate',
                'running',
                'transformed',
                'splitted',
                'understood',
                'embedding',
                'cancel',
                'finish',
                'error'
            ])
            .optional(),
        expectedRevision: nonEmpty.max(128).optional()
    })
    .strict()

export const workspaceKnowledgebaseIndexStatusInputSchema = z
    .object({
        projectId,
        knowledgebaseRef: workspaceKnowledgebaseRefSchema,
        expectedRevision: nonEmpty.max(128).optional()
    })
    .strict()

export const workspaceKnowledgebaseStartProcessingInputSchema = z
    .object({
        projectId,
        knowledgebaseRef: workspaceKnowledgebaseRefSchema,
        documentIds: z.array(z.string().uuid()).min(1).max(50),
        expectedRevision: nonEmpty.max(128),
        confirmed: z.literal(true)
    })
    .strict()

export type WorkspaceKnowledgebaseRefInput = z.infer<typeof workspaceKnowledgebaseRefSchema>
export type WorkspaceKnowledgebasesCatalogInput = z.infer<typeof workspaceKnowledgebasesCatalogInputSchema>
export type WorkspaceKnowledgebaseDocumentsInput = z.infer<typeof workspaceKnowledgebaseDocumentsInputSchema>
export type WorkspaceKnowledgebaseIndexStatusInput = z.infer<typeof workspaceKnowledgebaseIndexStatusInputSchema>
export type WorkspaceKnowledgebaseStartProcessingInput = z.infer<
    typeof workspaceKnowledgebaseStartProcessingInputSchema
>
