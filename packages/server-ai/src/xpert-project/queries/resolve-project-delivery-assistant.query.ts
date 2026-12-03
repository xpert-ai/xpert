import { Query } from '@nestjs/cqrs'
import type { EntityManager } from 'typeorm'
import type {
    ProjectPipelineContext,
    ProjectPipelineOperationContext,
    RuntimeIdentityScope
} from '@xpert-ai/plugin-sdk'

export type ActiveDeliveryAssistant = { handlerRef: string; context: ProjectPipelineOperationContext }

/**
 * Resolve a host-bound Assistant conversation to its active delivery task before a domain write.
 * Pass the current actor and the caller's transaction manager before taking domain locks. This query
 * holds the Project cancellation lock until that transaction ends. Ordinary conversations return null;
 * a known but cancelled, superseded or mismatched task is rejected, never treated as ordinary chat.
 */
export class ResolveProjectDeliveryAssistantQuery extends Query<ActiveDeliveryAssistant | null> {
    constructor(
        readonly context: ProjectPipelineContext,
        readonly invocation: Readonly<RuntimeIdentityScope>,
        readonly manager: EntityManager
    ) {
        super()
    }
}
