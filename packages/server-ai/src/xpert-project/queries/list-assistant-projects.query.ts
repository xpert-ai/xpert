import { Query } from '@nestjs/cqrs'
import type { TXpertProjectAccessRole } from '@xpert-ai/contracts'
import type { ProjectAccessActor } from '@xpert-ai/plugin-sdk'

/** Read active projects bound to this Assistant within the authenticated human actor's own memberships. */
export class ListAssistantProjectsQuery extends Query<
    Array<{ id: string; name: string; role: TXpertProjectAccessRole }>
> {
    constructor(
        readonly actor: ProjectAccessActor,
        readonly assistantId: string,
        readonly projectId?: string
    ) {
        super()
    }
}
