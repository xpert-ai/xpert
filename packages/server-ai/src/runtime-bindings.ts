import { ViewMiddlewareRuntimeCapability, type ViewMiddlewareRuntimeResolver } from '@xpert-ai/plugin-sdk'
import { viewDomainBindings } from './shared/runtime/view-domain-bindings'
import { checkMiddlewareCaller } from './shared/runtime/view-middleware-lease'
import { CapabilityBindingRegistry } from './shared/runtime/capability-binding-registry'
import { createProjectCapabilityBindings } from './xpert-project/services/project-capability-bindings'
import { CodingToolCatalogBinding } from './model-execution/coding-tool-catalog.binding'

// Assemble trusted host policies at bootstrap. Importing runtime utilities must not initialize domain APIs.
export function hostCapabilityBindings(catalog = new CodingToolCatalogBinding()): CapabilityBindingRegistry {
    return new CapabilityBindingRegistry([
        createProjectCapabilityBindings(),
        ...viewDomainBindings,
        catalog,
        {
            // Expose the resolver operation without handing its Nest dependencies to the provider.
            namespace: ViewMiddlewareRuntimeCapability.id,
            bind({ id, parent, chain, permission }) {
                if (
                    (permission && !permission.operations.includes('resolve')) ||
                    chain.length !== 1 ||
                    !chain[0].view?.features.length ||
                    chain[0].view.restricted ||
                    id !== ViewMiddlewareRuntimeCapability.id
                )
                    return undefined
                const resolver = parent.get(ViewMiddlewareRuntimeCapability)
                if (!resolver) return undefined
                return {
                    async resolve(input) {
                        checkMiddlewareCaller(chain)
                        const result = await resolver.resolve(input)
                        checkMiddlewareCaller(chain)
                        return result
                    }
                } satisfies ViewMiddlewareRuntimeResolver
            }
        }
    ])
}
