import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { environment } from '@xpert-ai/server-config'
import { z } from 'zod'

// The grant also requires an issued receipt. A successful confirmation consumes it across replicas.
const sign = (data: string) =>
    createHmac('sha256', environment.secretsEncryptionKey)
        .update('resource-card/review/v1/' + data)
        .digest('hex')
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
