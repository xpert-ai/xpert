import { ForbiddenException, Inject, Injectable } from '@nestjs/common'
import type { ExecutionReviewApi } from '@xpert-ai/contracts'
import { ExecutionReviewRuntimeCapability, RuntimeCapabilityProvider } from '@xpert-ai/plugin-sdk'
import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import type { CapabilityScope } from '../../shared/runtime/capability-binding-registry'
import { ExecutionReviewService } from './execution-review.service'

const CapabilityMethod = capabilityMethodFor(ExecutionReviewRuntimeCapability)

function denied(): never {
    throw new ForbiddenException()
}

/** Host metadata and the callback-scoped adapter for execution review. */
@Injectable()
@RuntimeCapabilityProvider(ExecutionReviewRuntimeCapability)
export class ExecutionReviewRuntimeProvider {
    constructor(@Inject(ExecutionReviewService) private readonly reviews: Pick<ExecutionReviewService, 'forView'>) {}

    @CapabilityMethod({ access: 'read' })
    list(): ReturnType<ExecutionReviewApi['list']> {
        return denied()
    }

    @CapabilityMethod({ access: 'read' })
    get(): ReturnType<ExecutionReviewApi['get']> {
        return denied()
    }

    @CapabilityMethod({ access: 'write' })
    submit(): ReturnType<ExecutionReviewApi['submit']> {
        return denied()
    }

    /** Build a fresh facade for one callback. The facade never escapes the lease created by bindView. */
    bind(scope: CapabilityScope, action = false): Partial<ExecutionReviewApi> | undefined {
        const middleware = scope.middleware
        if (!middleware) return
        if (
            middleware.resolvedProvider !== 'customer-intent-review' ||
            middleware.requiredFeature !== 'customer-intent.review'
        )
            return
        if (!middleware.projectAccess?.canManage || !middleware.scope.projectId) return denied()

        const review = this.reviews.forView(middleware.scope, {
            feature: middleware.requiredFeature,
            projectAccess: middleware.projectAccess
        })
        if (!review) return denied()
        const target = (id: string) => (id === 'assistant.customer_service_intent' ? id : denied())
        return action
            ? { submit: (id, input) => review.submit(target(id), input) }
            : {
                  list: (id, query) => review.list(target(id), query),
                  get: (id, executionId) => review.get(target(id), executionId)
              }
    }
}
