import { Query } from '@nestjs/cqrs'
import type { TemplateInstallation } from '@xpert-ai/contracts'

/**
 * Read an existing receipt for the current author. The trusted caller supplies its
 * idempotency key prefix to restrict access to the originating context. Never starts work.
 */
export class GetTemplateInstallationQuery extends Query<TemplateInstallation> {
    constructor(
        readonly id: string,
        readonly keyPrefix: string
    ) {
        super()
    }
}
