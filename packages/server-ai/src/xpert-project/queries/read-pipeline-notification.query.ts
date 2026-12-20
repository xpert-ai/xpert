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

export type PipelineNoticeView = Pick<PipelineNotification, 'presentation' | 'action'> | null

/** Positional results retain the source order and leave inaccessible entries empty. */
export class ReadPipelineNotificationsQuery extends Query<PipelineNoticeView[]> {
    constructor(
        readonly recipient: ReadPipelineNotificationQuery['recipient'],
        readonly sources: readonly PipelineNotification['source'][],
        readonly organizationId: string | null
    ) {
        super()
    }
}
