import { z } from 'zod/v3'

// A tool can yield a reference, never executable markup or a client-supplied result.
// The reference still needs verification against the current execution and provider.
const pending = z.object({
    ok: z.literal(true),
    executed: z.literal(false),
    status: z.literal('awaiting_selection'),
    widgetId: z.string().min(1).max(128)
})

export function pendingWidgetId(raw: unknown): string | undefined {
    if (typeof raw === 'string') {
        if (raw.length > 4096 || !raw.includes('awaiting_selection')) return
        try {
            raw = JSON.parse(raw)
        } catch {
            return
        }
    }
    const parsed = pending.safeParse(raw)
    return parsed.success ? parsed.data.widgetId : undefined
}
