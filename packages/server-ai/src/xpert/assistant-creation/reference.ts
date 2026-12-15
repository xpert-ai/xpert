import { createHmac, timingSafeEqual } from 'node:crypto'
import { ForbiddenException } from '@nestjs/common'
import { environment } from '@xpert-ai/server-config'
import { z } from 'zod'
import { type Origin, sourcePrefix } from './actor'

/** Sign an assistant ID for the current creator, user and thread. The ID remains visible in the reference. */
export function targetRef(origin: Origin, id: string) {
    const digest = createHmac('sha256', environment.secretsEncryptionKey)
        .update('author/v1/' + sourcePrefix(origin) + id)
        .digest('hex')
    return id + '.' + digest
}
export const target = z.string().regex(/^[\da-f-]{36}\.[a-f0-9]{64}$/)

/** Reject altered, out-of-scope and self references. The returned ID still requires a live authoring check. */
export function verifyTarget(origin: Origin, ref: string) {
    const [id] = target.parse(ref).split('.')
    if (
        !z.string().uuid().safeParse(id).success ||
        id === origin.creator ||
        !timingSafeEqual(Buffer.from(ref), Buffer.from(targetRef(origin, id)))
    )
        throw new ForbiddenException()
    return id
}
