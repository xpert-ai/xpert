import type { ViewBinding } from '../../shared/runtime/view-domain-bindings'
import { ExecutionReviewRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { ExecutionReviewRuntimeProvider } from './execution-review-runtime.provider'

/** Uses the ordinary View binder for both View and View-middleware callbacks. */
export const executionReviewView: ViewBinding = {
    middleware: true,
    adapt: (scope, action) => {
        const provider = scope.parent.get<ExecutionReviewRuntimeProvider>(ExecutionReviewRuntimeCapability.id)
        if (!provider) return
        const guarded = provider.bind(scope, action)
        return guarded ? { source: guarded, guarded } : undefined
    }
}
