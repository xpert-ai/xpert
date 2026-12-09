import { createHash } from 'node:crypto'
import type { OutputQuietHours } from '@xpert-ai/contracts'
import type { NotificationRecipient } from '@xpert-ai/plugin-sdk'

export type Recipient = NotificationRecipient

export function digest(parts: unknown[]) {
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export function quietUntil(now: Date, quiet?: OutputQuietHours | null): Date | null {
    if (!quiet) return null
    const format = new Intl.DateTimeFormat('en-GB', {
        timeZone: quiet.zone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    })
    const inside = (date: Date) => {
        const time = format.format(date)
        return quiet.start < quiet.end
            ? time >= quiet.start && time < quiet.end
            : time >= quiet.start || time < quiet.end
    }
    if (!inside(now)) return null
    // Advance real instants so skipped and repeated local minutes both follow the user's clock.
    let instant = new Date(now)
    instant.setUTCSeconds(0, 0)
    do {
        instant = new Date(instant.getTime() + 60000)
    } while (inside(instant))
    return instant
}
