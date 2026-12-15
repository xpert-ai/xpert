import type { IconDefinition } from '../types'

export interface AssistantCapabilityDeclaration {
  key: string
  /** Required capabilities cannot be disabled; optional capabilities default to off. */
  required?: boolean
}

export type AssistantCapabilityClient =
  /** Browser client without access to native desktop tools. */
  | 'web'
  /** Native desktop client; local tool availability is checked by the host. */
  | 'desktop'

export type AssistantCapabilityClientRequirement =
  /** Requires the native host's command execution facility and its approval policy. */
  | 'desktop-shell'
  /** Requires native window control support and user authorization. */
  | 'desktop-window-control'

/** Provider-owned guidance. Examples describe possible outcomes and confer no access or execution rights. */
export interface AssistantCapabilityGuide<T = string> {
  category?: /** Organizing projects, shared work and scheduled tasks. */
    | 'project'
    /** Working with software, commands or execution environments. */
    | 'development'
    /** Exchanging information with the user. */
    | 'conversation'
    /** Discovering or using resources, assistants, tools and skills. */
    | 'resources'
  examples?: readonly { prompt: T; result: T }[]
  /** General conditions independent of current availability. */
  usageNotes?: T
  /** References to related capabilities by stable key, without dependency semantics. */
  relatedCapabilities?: readonly { key: string; hint: T }[]
}

/** Public creation metadata; availability is a preflight result, never a runtime authorization grant. */
export interface AssistantCapabilityOption {
  key: string
  label: string
  description: string
  /** Optional presentation metadata supplied by the capability provider. */
  icon?: IconDefinition
  guide?: AssistantCapabilityGuide
  supportsQuickCreation?: boolean
  /** Already present in the source workflow and retained independently of optional selections. */
  enabled?: boolean
  available?: boolean
  reason?: string
  /** Omitted means the capability can be used from both clients. */
  supportedClients?: readonly AssistantCapabilityClient[]
  clientRequirements?: readonly AssistantCapabilityClientRequirement[]
}

/** Portable identity for an existing workspace connection; never a URL or credential. */
export interface AssistantCapabilityToolsetRequirement {
  bindingKey: string
  category: 'mcp'
  requiredTools: readonly string[]
  /** Omitted means the primary Agent. */
  targetAgentKey?: string
}

/** Credential-free resource snapshot used during graph composition. */
export interface AssistantCapabilityToolsetBinding {
  requirement: AssistantCapabilityToolsetRequirement
  toolset: {
    id: string
    name: string
    type?: string
    category: 'mcp'
    options: { capabilityBindingKey: string }
  }
}

/** Structural template preview, never an authorization decision for a running user. */
export interface AssistantCapabilitySummary {
  agents: { key: string; label: string; middleware: { provider: string; toolNames: string[] }[] }[]
  skills: {
    pluginName: string
    source?: import('./assistant-template-dependencies.model').AgentPluginTemplateDependencySource
    componentKey: string
    targetAgentKey?: string
  }[]
  sandbox: boolean
}
