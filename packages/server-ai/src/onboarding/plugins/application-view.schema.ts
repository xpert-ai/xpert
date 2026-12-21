import { z } from 'zod/v3'
import { invalidApplicationInitializeRequest } from '../../plugin-resource/application-toolsets/application-initialize.schema'

export const viewMode = z.enum(['setup', 'discover'])
export const viewRequest = z
    .object({
        actionKey: z.string().min(1).max(64),
        input: z.record(z.unknown())
    })
    .strict()
export const applicationProvider = 'platform.application-management'
export const applicationSlot = 'organization.applications'
export const publicKey = (mode: z.output<typeof viewMode>) => applicationProvider + '__' + mode

export function parseInput<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
    const result = schema.safeParse(value)
    if (!result.success) throw invalidApplicationInitializeRequest()
    return result.data
}
