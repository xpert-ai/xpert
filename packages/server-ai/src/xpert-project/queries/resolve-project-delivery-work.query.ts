import { Query } from '@nestjs/cqrs'
import type { EntityManager } from 'typeorm'
import type { ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'

/**
 * Revalidate a platform delivery operation immediately before a domain write.
 * Supply trusted persisted work and the caller's transaction manager before taking domain locks.
 * Returns the stored context while holding the Project cancellation lock; caller-supplied subjects
 * never replace the persisted task's authority. Actor and current Project access are checked anew.
 */
export class ResolveProjectDeliveryWorkQuery extends Query<{
    handlerRef: string
    context: ProjectPipelineOperationContext
}> {
    constructor(
        readonly context: ProjectPipelineOperationContext,
        readonly manager: EntityManager
    ) {
        super()
    }
}
