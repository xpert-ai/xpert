import { DefaultRuntimeCapabilityRegistry, ExecutionReviewRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { ViewOperations } from '@xpert-ai/server-core'
import { CapabilityBindingRegistry, type CapabilityScope } from '../../shared/runtime/capability-binding-registry'
import { viewDomainBindings } from '../../shared/runtime/view-domain-bindings'
import { executionReviewView } from './execution-review-runtime.binding'
import { ExecutionReviewRuntimeProvider } from './execution-review-runtime.provider'

function scope(provider: ExecutionReviewRuntimeProvider, middleware = true): CapabilityScope {
    const root = new DefaultRuntimeCapabilityRegistry().register(ExecutionReviewRuntimeCapability, provider)
    const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'reviewer' }
    return {
        id: ExecutionReviewRuntimeCapability.id,
        parent: root,
        chain: [
            {
                ...actor,
                pluginName: '@xpert-ai/plugin-draft',
                scopeKey: 'org',
                runtimePermissions: [
                    {
                        type: 'runtime',
                        capability: ExecutionReviewRuntimeCapability.id,
                        operations: ['list', 'get', 'submit']
                    }
                ],
                view: {
                    context: {
                        ...actor,
                        hostType: 'agent',
                        hostId: 'assistant',
                        slots: []
                    },
                    key: 'intent-review',
                    operation: ViewOperations.ReadData,
                    features: ['customer-intent.review'],
                    isDraft: false,
                    restricted: false
                }
            }
        ] as never,
        check: jest.fn(),
        ...(middleware
            ? {
                  middleware: {
                      resolvedProvider: 'customer-intent-review',
                      requiredFeature: 'customer-intent.review',
                      scope: { ...actor, projectId: 'project', xpertId: 'assistant' },
                      projectAccess: { role: 'manager', canRead: true, canEdit: true, canManage: true, canUse: true }
                  }
              }
            : {})
    }
}

describe('ExecutionReview capability binding', () => {
    it('uses the same registry as ordinary Views while opting into middleware assembly', () => {
        const api = { list: jest.fn(), get: jest.fn(), submit: jest.fn() }
        const provider = new ExecutionReviewRuntimeProvider({ forView: jest.fn(() => api) })
        const bindings = new CapabilityBindingRegistry(
            viewDomainBindings([
                [{ id: 'platform.agent-evolution' }, undefined],
                [ExecutionReviewRuntimeCapability, executionReviewView]
            ])
        )

        expect(bindings.middlewareNamespaces()).toEqual([ExecutionReviewRuntimeCapability.id])
        expect(bindings.bind(scope(provider, false))).toBeUndefined()
        const bound = bindings.bindMiddleware(scope(provider))!
        expect(Object.keys(bound)).toEqual(['list', 'get'])
        expect(api.submit).not.toHaveBeenCalled()
    })
})
