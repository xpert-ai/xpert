import { z } from 'zod/v3'

export const toolMode = z.enum(['inherit', 'allowlist', 'none'])
export const toolNames = z.array(z.string().trim().min(1))
export const toolRequest = z
    .object({
        mode: toolMode,
        names: toolNames.optional().describe('Exact tool names for allowlist only. An empty list disables all tools.')
    })
    .strict()
    .describe('Optionally narrow this worker to selected tools or no tools. Cannot grant additional tools.')

// Undefined preserves the original worker compiler. An empty set must never mean unrestricted.
export function configuredToolNames(mode: z.infer<typeof toolMode>, names?: string): ReadonlySet<string> | undefined {
    if (mode === 'inherit') return undefined
    if (mode === 'none') return new Set()
    return new Set(
        (names ?? '')
            .split(/[,，\n]/)
            .map((name) => name.trim())
            .filter(Boolean)
    )
}

export function resolveToolNames(
    ceiling: ReadonlySet<string> | undefined,
    request: z.infer<typeof toolRequest> | undefined,
    registered: ReadonlyMap<string, unknown>
): string[] | undefined {
    if (request?.mode === 'allowlist' && !request.names)
        throw new Error('tools.names is required for allowlist. Use an empty array to disable all tools.')
    if (request?.mode !== 'allowlist' && request?.names !== undefined)
        throw new Error('tools.names can only be used with allowlist.')
    if (request?.mode === 'none' || ceiling?.size === 0) return []
    const selected = request?.mode === 'allowlist' ? request.names : ceiling
    if (!selected) return undefined
    return [...new Set(selected)].filter((name) => registered.has(name) && (!ceiling || ceiling.has(name))).sort()
}
