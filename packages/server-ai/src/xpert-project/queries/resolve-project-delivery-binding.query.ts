import { Query } from '@nestjs/cqrs'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'
import type { EntityManager } from 'typeorm'

/** Select an applicable delivery binding with Project edit authority; never expose configuration secrets.
 * A caller transaction serializes preparation with Project cancellation and configuration changes. */
export class ResolveProjectDeliveryBindingQuery extends Query<{ id: string; templateRef: string }> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly resolverRef: string,
        readonly bindingId?: string,
        readonly preferredTemplateRef?: string,
        readonly manager?: EntityManager
    ) {
        super()
    }
}
