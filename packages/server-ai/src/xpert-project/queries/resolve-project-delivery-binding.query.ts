import { Query } from '@nestjs/cqrs'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'

/** Select an applicable delivery binding with Project edit authority; never expose configuration secrets. */
export class ResolveProjectDeliveryBindingQuery extends Query<{ id: string; templateRef: string }> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly resolverRef: string,
        readonly bindingId?: string,
        readonly preferredTemplateRef?: string
    ) {
        super()
    }
}
