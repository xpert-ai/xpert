import { CapabilityBindingRegistry } from './shared/runtime/capability-binding-registry'
import { createProjectCapabilityBindings } from './xpert-project/services/project-capability-bindings'
import { CodingToolCatalogBinding } from './model-execution/coding-tool-catalog.binding'

// Assemble trusted host policies at bootstrap. Importing runtime utilities must not initialize domain APIs.
export function hostCapabilityBindings(catalog = new CodingToolCatalogBinding()): CapabilityBindingRegistry {
    return new CapabilityBindingRegistry([createProjectCapabilityBindings(), catalog])
}
