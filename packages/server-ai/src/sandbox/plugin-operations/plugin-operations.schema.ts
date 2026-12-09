import { z } from 'zod/v3'

export const scopeSchema = z
    .object({
        tenantId: z.string().uuid(),
        organizationId: z.string().uuid(),
        userId: z.string().uuid(),
        pluginName: z.string().min(1).max(200)
    })
    .strict()
export const receiptSchema = z
    .object({
        version: z.literal(1),
        operationId: z.string().uuid(),
        processId: z.string().uuid(),
        environmentId: z.string().min(1).max(200),
        provider: z.string().min(1).max(100),
        workspacePath: z.string().min(1).max(1024)
    })
    .strict()
export const metadataSchema = z
    .object({
        version: z.literal(1),
        kind: z.literal('plugin-operation'),
        owner: scopeSchema,
        receipt: receiptSchema,
        installationId: z.string().uuid(),
        processOutcome: z
            .object({ state: z.literal('not_started'), reason: z.enum(['startup_rejected', 'cancelled']) })
            .strict()
            .optional()
    })
    .strict()
const text = (maximum: number) =>
    z
        .string()
        .max(maximum)
        .refine((value) => !value.includes('\0'))
export const startSchema = z
    .object({
        command: text(1024).refine(Boolean),
        args: z.array(text(256 * 1024)).max(128),
        environment: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), text(16384)).optional(),
        timeoutMs: z
            .number()
            .int()
            .min(1000)
            .max(60 * 60 * 1000),
        privateFiles: z.unknown().optional()
    })
    .strict()
