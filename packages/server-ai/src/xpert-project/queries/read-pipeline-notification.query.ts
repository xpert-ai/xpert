import { Query } from '@nestjs/cqrs'
import type { PipelineNotification } from '@xpert-ai/contracts'
/** Reauthorizes a saved Pipeline notice for its account recipient, without performing business work. */
export class ReadPipelineNotificationQuery extends Query<Pick<PipelineNotification, 'presentation' | 'action'> | null> {
    constructor(
        readonly recipient: { tenantId: string; userId: string },
        readonly source: PipelineNotification['source']
    ) {
        super()
    }
}
