import type { IAssistantBindingToolPreferences } from '@xpert-ai/contracts'

// Fixed bindings, including disabled ones, must not be rediscovered through a second route.
export const DISCOVERY_CONTEXT = Symbol('mcpDiscovery')
export interface DiscoveryContext {
    [DISCOVERY_CONTEXT]?: {
        bound: Set<string>
        preferences?: IAssistantBindingToolPreferences
        env?: Record<string, unknown>
    }
}
