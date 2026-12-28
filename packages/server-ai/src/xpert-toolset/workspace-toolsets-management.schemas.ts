import { z } from 'zod/v3'
import { XpertToolsetCategoryEnum } from '@xpert-ai/contracts'

const nonEmptyString = z.string().trim().min(1)
const projectId = z.string().uuid().optional()
const enabledToolsSchema = z
    .array(nonEmptyString.max(300))
    .min(1)
    .max(1000)
    .refine((values) => new Set(values).size === values.length, { message: 'enabled tool names must be unique.' })

export const workspaceToolsetRefSchema = z
    .object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(1).max(200).optional()
    })
    .strict()
    .refine((value) => Boolean(value.id || value.name), {
        message: 'Provide a toolset id or exact toolset name.'
    })

export const workspaceToolsetsCatalogInputSchema = z
    .object({
        projectId,
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional(),
        category: z.union([z.nativeEnum(XpertToolsetCategoryEnum), z.literal('command')]).optional()
    })
    .strict()

export const workspaceToolsetInspectInputSchema = z
    .object({
        projectId,
        toolsetRef: workspaceToolsetRefSchema,
        expectedRevision: nonEmptyString.max(128).optional()
    })
    .strict()

export const workspaceMcpCapabilitiesInputSchema = z
    .object({
        projectId,
        toolsetRef: workspaceToolsetRefSchema,
        expectedRevision: nonEmptyString.max(128).optional()
    })
    .strict()

export const workspaceMcpBindingPreviewInputSchema = z
    .object({
        projectId,
        toolsetRef: workspaceToolsetRefSchema,
        assistantId: z.string().uuid().optional(),
        enabled: enabledToolsSchema.nullable().optional(),
        expectedRevision: nonEmptyString.max(128).optional()
    })
    .strict()

/**
 * Applies one MCP toolset binding to an editable Assistant draft after the
 * caller has explicitly confirmed the proposed change. `enabled: null` removes
 * the binding, while a non-empty list selects the tools to retain.
 */
export const workspaceMcpBindingApplyInputSchema = z
    .object({
        projectId,
        toolsetRef: workspaceToolsetRefSchema,
        assistantId: z.string().uuid(),
        enabled: enabledToolsSchema.nullable(),
        expectedRevision: nonEmptyString.max(128),
        confirmed: z.literal(true)
    })
    .strict()

export type WorkspaceToolsetRefInput = z.infer<typeof workspaceToolsetRefSchema>
export type WorkspaceToolsetsCatalogInput = z.infer<typeof workspaceToolsetsCatalogInputSchema>
export type WorkspaceToolsetInspectInput = z.infer<typeof workspaceToolsetInspectInputSchema>
export type WorkspaceMcpCapabilitiesInput = z.infer<typeof workspaceMcpCapabilitiesInputSchema>
export type WorkspaceMcpBindingPreviewInput = z.infer<typeof workspaceMcpBindingPreviewInputSchema>
export type WorkspaceMcpBindingApplyInput = z.infer<typeof workspaceMcpBindingApplyInputSchema>
