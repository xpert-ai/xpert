// Read-only compatibility for publications written before providers declared template policies.
// These schemas decode stored data only; they never authorize publication or installation.
import { z } from 'zod'

const key = z.string().min(1).max(160)
/** @deprecated New publications store provider-owned options in the common middleware envelope. */
export const legacyPortableMiddlewareSchema = z.union([
    z
        .object({
            key,
            provider: z.enum(['SandboxFile', 'SkillEngineering', 'SkillFeedback']),
            required: z.boolean(),
            tools: z.record(z.boolean())
        })
        .strict()
        .transform((node) => ({ ...node, options: {} })),
    z
        .object({
            key,
            provider: z.literal('ConnectorMiddleware'),
            required: z.boolean(),
            connectorProvider: key
        })
        .strict()
        .transform(({ connectorProvider, ...node }) => ({
            ...node,
            tools: {},
            options: { provider: connectorProvider }
        }))
])
