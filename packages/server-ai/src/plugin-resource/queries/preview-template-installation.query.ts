import { Query } from '@nestjs/cqrs'
import type { TXpertTemplate } from '@xpert-ai/contracts'

/** Fingerprints of the selected template and resolved dependencies bound to an approval. */
export type TemplateInstallationPreview = { sourceHash: string; dependencies: string }

/**
 * Prepare a read-only preview of an accessible template before requesting approval.
 * Leave workspaceId unset only when the personal workspace has yet to be provisioned.
 */
export class PreviewTemplateInstallationQuery extends Query<TemplateInstallationPreview> {
    constructor(
        readonly template: TXpertTemplate,
        readonly workspaceId?: string
    ) {
        super()
    }
}
