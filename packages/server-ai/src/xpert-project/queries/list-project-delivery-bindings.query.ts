import { Query } from '@nestjs/cqrs'
import type { ProjectPipelineContext } from '@xpert-ai/plugin-sdk'

/** List applicable delivery choices for an authorized editor without disclosing binding configuration. */
export class ListProjectDeliveryBindingsQuery extends Query<Array<{ id: string; title: string }>> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly resolverRef: string
    ) {
        super()
    }
}
