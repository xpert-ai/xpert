import type { ICopilotModel } from '@xpert-ai/contracts'
import { Query } from '@nestjs/cqrs'

/** Resolves model capacity for an already-authorized model reference within its tenant. */
export class GetCopilotModelContextSizeQuery extends Query<number | undefined> {
    constructor(
        readonly tenantId: string,
        readonly model: ICopilotModel
    ) {
        super()
    }
}
