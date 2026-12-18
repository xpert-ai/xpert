import { Injectable } from '@nestjs/common'
import { createHmac, randomUUID } from 'node:crypto'
import { DataSource, IsNull } from 'typeorm'
import { decryptSecret, encryptSecret } from '@xpert-ai/server-core'
import { environment } from '@xpert-ai/server-config'
import {
    resourceCardActionResultSchema,
    type ResourceCardActionRequest,
    type ResourceCardActionResult
} from '@xpert-ai/contracts'
import type { ResourceCardActionContext } from '@xpert-ai/plugin-sdk'
import { ResourceCardActionReceipt } from './action-receipt.entity'
import { digest, result } from './action-result'

function keyFor(id: string) {
    return createHmac('sha256', environment.secretsEncryptionKey)
        .update('resource-card/receipt/v1/' + id)
        .digest('hex')
}

@Injectable()
export class ResourceCardActionReceipts {
    constructor(private readonly db: DataSource) {}

    // The unique insert is the admission boundary. The receipt survives worker loss, including
    // a crash after a domain write but before we can certify the result. Never take over a pending key.
    async once(
        principal: ResourceCardActionContext['principal'],
        request: ResourceCardActionRequest,
        scope: { sourceDigest: string; resourceDigest: string; canIssueReview: boolean },
        ticket: string | undefined,
        invoke: () => Promise<ResourceCardActionResult>
    ): Promise<ResourceCardActionResult> {
        const rows = this.db.getRepository(ResourceCardActionReceipt)
        const id = randomUUID()
        const { sourceDigest, resourceDigest, canIssueReview } = scope
        const { requestId, idempotencyKey, ...input } = request
        const identity = { ...principal, keyDigest: digest(idempotencyKey) }
        const inputDigest = digest(input)
        const claimedTicket = ticket ? digest(ticket) : null
        const unknown = result(request, 'unknown')
        if (claimedTicket && !(await rows.existsBy({ ...principal, issuedTicket: claimedTicket, outcome: 'success' })))
            return result(request, 'forbidden')
        const claim = await rows
            .createQueryBuilder()
            .insert()
            .values({
                ...identity,
                id,
                actionId: request.actionId,
                inputDigest,
                sourceDigest,
                resourceDigest,
                expectedRevision: request.expectedRevision?.toString() ?? null,
                traceDigest: digest(requestId),
                claimedTicket
            })
            .orIgnore()
            .returning(['id'])
            .execute()
        if (claim.raw.length !== 1) {
            const prior = await rows.findOneBy(identity)
            if (!prior || prior.inputDigest !== inputDigest) return result(request, 'invalid')
            if (prior.sourceDigest !== sourceDigest || prior.resourceDigest !== resourceDigest)
                return result(request, 'stale')
            if (!prior.encryptedResult || !prior.outcome) return unknown
            try {
                return resourceCardActionResultSchema.parse(
                    JSON.parse(decryptSecret(prior.encryptedResult, keyFor(prior.id)))
                )
            } catch {
                return unknown
            }
        }
        let outcome: ResourceCardActionResult
        try {
            outcome = resourceCardActionResultSchema.parse(await invoke())
        } catch {
            outcome = unknown
        }
        try {
            const offered = canIssueReview && outcome.outcome === 'success' ? outcome.data?.ticket : null
            const update = await rows.update(
                { ...identity, id, outcome: IsNull() },
                {
                    outcome: outcome.outcome,
                    revision: outcome.revision?.toString() ?? null,
                    encryptedResult: encryptSecret(JSON.stringify(outcome), keyFor(id)),
                    issuedTicket: typeof offered === 'string' ? digest(offered) : null
                }
            )
            return update.affected === 1 ? outcome : unknown
        } catch {
            return unknown
        }
    }
}
