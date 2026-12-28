import { z } from 'zod/v3'

const nonEmpty = z.string().trim().min(1)
const projectId = z.string().uuid().optional()
const connectorRef = z
    .object({ id: z.string().uuid().optional(), provider: nonEmpty.max(200).optional() })
    .strict()
    .refine((value) => Boolean(value.id || value.provider), { message: 'Provide a connector id or provider.' })

export const workspaceConnectorsCatalogInputSchema = z
    .object({
        projectId,
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional()
    })
    .strict()

export const workspaceConnectorInspectInputSchema = z
    .object({ projectId, connectorRef, expectedRevision: nonEmpty.max(128).optional() })
    .strict()
export const workspaceConnectorHealthInputSchema = z
    .object({ projectId, connectorRef, expectedRevision: nonEmpty.max(128).optional() })
    .strict()

export const workspacePluginResourcesCatalogInputSchema = z
    .object({
        projectId,
        pluginName: nonEmpty.max(240).optional(),
        target: z.enum(['workspace', 'xpert']).optional(),
        xpertId: z.string().uuid().optional(),
        agentKey: z.string().trim().max(200).optional(),
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional()
    })
    .strict()

export type WorkspaceConnectorsCatalogInput = z.infer<typeof workspaceConnectorsCatalogInputSchema>
export type WorkspaceConnectorInspectInput = z.infer<typeof workspaceConnectorInspectInputSchema>
export type WorkspaceConnectorHealthInput = z.infer<typeof workspaceConnectorHealthInputSchema>
export type WorkspacePluginResourcesCatalogInput = z.infer<typeof workspacePluginResourcesCatalogInputSchema>
