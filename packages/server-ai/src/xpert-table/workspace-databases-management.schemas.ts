import { z } from 'zod/v3'

const nonEmpty = z.string().trim().min(1)
const projectId = z.string().uuid().optional()

export const workspaceDatabaseRefSchema = z
    .object({
        id: z.string().uuid().optional(),
        name: nonEmpty.max(200).optional()
    })
    .strict()
    .refine((value) => Boolean(value.id || value.name), {
        message: 'Provide a database id or exact database name.'
    })

export const workspaceDatabasesCatalogInputSchema = z
    .object({
        projectId,
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional()
    })
    .strict()

export const workspaceDatabaseSchemasInputSchema = z
    .object({
        projectId,
        databaseRef: workspaceDatabaseRefSchema,
        expectedRevision: nonEmpty.max(128).optional()
    })
    .strict()

export const workspaceDatabaseTablesInputSchema = z
    .object({
        projectId,
        databaseRef: workspaceDatabaseRefSchema,
        schema: nonEmpty.max(200).optional(),
        table: nonEmpty.max(200).optional(),
        search: z.string().trim().max(120).optional(),
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        expectedRevision: nonEmpty.max(128).optional()
    })
    .strict()

export const workspaceDatabaseHealthInputSchema = z
    .object({
        projectId,
        databaseRef: workspaceDatabaseRefSchema
    })
    .strict()

export type WorkspaceDatabaseRefInput = z.infer<typeof workspaceDatabaseRefSchema>
export type WorkspaceDatabasesCatalogInput = z.infer<typeof workspaceDatabasesCatalogInputSchema>
export type WorkspaceDatabaseSchemasInput = z.infer<typeof workspaceDatabaseSchemasInputSchema>
export type WorkspaceDatabaseTablesInput = z.infer<typeof workspaceDatabaseTablesInputSchema>
export type WorkspaceDatabaseHealthInput = z.infer<typeof workspaceDatabaseHealthInputSchema>
