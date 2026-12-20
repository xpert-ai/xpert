import { CapabilityBindingRegistry } from './shared/runtime/capability-binding-registry'
import { createProjectCapabilityBindings } from './xpert-project/services/project-capability-bindings'

let bindings: CapabilityBindingRegistry | undefined

// Assemble trusted host policies at bootstrap. Importing runtime utilities must not initialize domain APIs.
export function hostCapabilityBindings(): CapabilityBindingRegistry {
    return (bindings ??= new CapabilityBindingRegistry([createProjectCapabilityBindings()]))
}
