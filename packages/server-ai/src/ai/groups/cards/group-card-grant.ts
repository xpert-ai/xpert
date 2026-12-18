import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

// Intent grants live for two minutes on the signing instance. Losing the key only invalidates unsent previews.
const key = randomBytes(32)
const sign = (data: string) => createHmac('sha256', key).update(data).digest('hex')
export function issueReviewGrant(scope: string, now = Date.now()) {
    const prefix = randomUUID() + '.' + (now + 120000)
    return prefix + '.' + sign(prefix + ':' + scope)
}
export function verifyReviewGrant(ticket: string, scope: string, now = Date.now()) {
    const [nonce, until, signature, extra] = ticket.split('.')
    if (
        extra !== undefined ||
        !z.string().uuid().safeParse(nonce).success ||
        !/^\d{13}$/.test(until) ||
        !/^[a-f0-9]{64}$/.test(signature) ||
        Number(until) <= now
    )
        return null
    return timingSafeEqual(Buffer.from(signature), Buffer.from(sign(nonce + '.' + until + ':' + scope))) ? nonce : null
}
