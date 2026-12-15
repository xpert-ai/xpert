import { Query } from '@nestjs/cqrs'
import type { TemplateInstallation } from '@xpert-ai/contracts'

/** Immutable request identity plus the precise attempt reviewed by the caller. */
export type TemplateInstallationAttempt = {
    attempt: number
    requestHash: string
    sourceHash: string
}

/**
 * Read an existing receipt for the current author. The trusted caller supplies its
 * idempotency key prefix to restrict access to the originating context. Never starts work.
 */
export class GetTemplateInstallationQuery extends Query<{
    receipt: TemplateInstallation
    review: TemplateInstallationAttempt
}> {
    constructor(
        readonly id: string,
        readonly keyPrefix: string
    ) {
        super()
    }
}
