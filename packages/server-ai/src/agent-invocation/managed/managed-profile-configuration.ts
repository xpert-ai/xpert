import { createHash } from 'node:crypto'
import type { AgentJson, ManagedAgentRuntimeProfile } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'

const json: z.ZodType<AgentJson> = z.lazy(() =>
    z.union([z.null(), z.boolean(), z.number().finite(), z.string(), z.array(json), z.record(json)])
)
function canonical(value: AgentJson): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
    if (value && typeof value === 'object')
        return `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
            .join(',')}}`
    return JSON.stringify(value)
}

/** Clone before persistence; equivalent key order reuses a binding, changed values create a new one. */
export function managedProfileConfiguration(configuration: ManagedAgentRuntimeProfile['configuration']) {
    if (configuration === undefined) return undefined
    const value = z.record(json).parse(configuration)
    return { value, revision: createHash('sha256').update(canonical(value)).digest('hex') }
}
