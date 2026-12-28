import { z } from 'zod/v3'

const nonEmpty = z.string().trim().min(1)

export const workspaceEnvironmentRefSchema = z
    .object({
        id: z.string().uuid().optional(),
        name: nonEmpty.max(200).optional()
    })
    .strict()
    .refine((value) => Boolean(value.id || value.name), {
        message: 'Provide an environment id or exact environment name.'
    })

export const workspaceEnvironmentsCatalogInputSchema = z
    .object({
        projectId: z.string().uuid().optional(),
        page: z.number().int().min(1).max(10000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        search: z.string().trim().max(120).optional()
    })
    .strict()

export const workspaceEnvironmentInspectInputSchema = z
    .object({
        projectId: z.string().uuid().optional(),
        environmentRef: workspaceEnvironmentRefSchema,
        expectedRevision: nonEmpty.max(128).optional()
    })
    .strict()

export const workspaceEnvironmentDefaultInputSchema = z
    .object({
        projectId: z.string().uuid().optional(),
        expectedRevision: nonEmpty.max(128).optional()
    })
    .strict()

export const workspaceEnvironmentSetDefaultInputSchema = z
    .object({
        projectId: z.string().uuid().optional(),
        environmentRef: workspaceEnvironmentRefSchema,
        expectedRevision: nonEmpty.min(1).max(128),
        confirmed: z.literal(true)
    })
    .strict()

const workspaceEnvironmentDefaultVariableSchema = z
    .object({
        name: nonEmpty.max(200).regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/),
        value: z.string().max(8192)
    })
    .strict()

export const workspaceEnvironmentUpdateVariablesInputSchema = z
    .object({
        projectId: z.string().uuid().optional(),
        environmentRef: workspaceEnvironmentRefSchema,
        variables: z.array(workspaceEnvironmentDefaultVariableSchema).min(1).max(200),
        expectedRevision: nonEmpty.min(1).max(128),
        confirmed: z.literal(true)
    })
    .strict()
    .superRefine((value, context) => {
        const names = value.variables.map((variable) => variable.name)
        if (new Set(names).size !== names.length) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['variables'],
                message: 'Variable names must be unique.'
            })
        }
    })

export type WorkspaceEnvironmentRefInput = z.infer<typeof workspaceEnvironmentRefSchema>
export type WorkspaceEnvironmentsCatalogInput = z.infer<typeof workspaceEnvironmentsCatalogInputSchema>
export type WorkspaceEnvironmentInspectInput = z.infer<typeof workspaceEnvironmentInspectInputSchema>
export type WorkspaceEnvironmentDefaultInput = z.infer<typeof workspaceEnvironmentDefaultInputSchema>
export type WorkspaceEnvironmentSetDefaultInput = z.infer<typeof workspaceEnvironmentSetDefaultInputSchema>
export type WorkspaceEnvironmentUpdateVariablesInput = z.infer<typeof workspaceEnvironmentUpdateVariablesInputSchema>
