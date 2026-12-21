import type { JSONValue } from './core.model'
import type { IconDefinition, TAvatar } from './types'
import type { I18nText } from './i18n.model'
import type { PluginMarketplaceAppConfig } from './plugin-application'

/** File-package App setup. Advanced native suites and analytics provisioning are not part of this contract. */
export type AgentPluginAppConfig = Pick<
  PluginMarketplaceAppConfig,
  | 'notifications'
  | 'scope'
  | 'assistantTemplateKey'
  | 'workspace'
  | 'knowledgebases'
  | 'systemIntegrations'
  | 'modelRequirements'
  | 'presentation'
  | 'entry'
>

/**
 * Selectable standard package, configured middleware, or published platform Assistant.
 * agent_plugin is distinct from a native server-code plugin.
 */
export type RuntimeResourceKind = 'agent_plugin' | 'middleware' | 'external_xpert'

/** Package usage role; omission preserves legacy ChatKit visibility. */
export type AgentPluginRole = 'capability' | 'assistant' | 'subagent'

/** Selection lookup retains metadata for existing references hidden from discovery. */
export type RuntimeResourceCatalogPurpose = 'browse' | 'selection'

/**
 * Availability in the current user/project context; execution still revalidates access.
 * partial means some components are usable; requires_auth needs Connector authorization;
 * configuration_required needs administrator configuration.
 */
export type RuntimeResourceStatus = 'ready' | 'requires_auth' | 'configuration_required' | 'partial' | 'unavailable'

/** Version-pinned catalog reference; copy both fields unchanged when selecting. */
export interface RuntimeResourceReference {
  /** Opaque resource ID, not necessarily a UUID; distinct from Connector or invocation IDs. */
  bindingId: string
  /** Opaque resource version; existing selections must not silently upgrade. */
  version: string
}

/** Presentation only. Executable instructions stay in the referenced SKILL.md. */
export interface AgentPluginCommandPresentation {
  label?: I18nText
  description?: I18nText
  argsHint?: string
}

export interface AgentPluginCommand extends AgentPluginCommandPresentation {
  /** Arguments interpreted by the skill, not separately executable commands. */
  subcommands?: Record<string, AgentPluginCommandPresentation>
}

/** A skill in an exact selected plugin version; never a workspace skill authorization. */
export interface RuntimeResourceSkillReference extends RuntimeResourceReference {
  skillKey: string
}

export interface RuntimeResourceCommand {
  skill: RuntimeResourceSkillReference
  packageName: string
  description: string
  command: AgentPluginCommand
}

/** Immutable template identity used by task-level Agent executions. */
export interface TemplateAgentSource extends RuntimeResourceReference {
  kind: 'agent_plugin_template'
  packageName: string
  digest: string
  templateKey: string
}

/**
 * Complete conversation selection, independent of graph runtimeCapabilities.
 * Updates apply to the next execution without changing the Assistant graph.
 */
export interface RuntimeResourcesSelection {
  /** Optimistic concurrency revision: use the latest server value; new selections start at zero. */
  revision: number
  /** Full replacement set; an empty array clears the selection. */
  resources: RuntimeResourceReference[]
}

/** Package or component diagnostic. Use code for programmatic handling, message for display. */
export interface AgentPluginDiagnostic {
  /** Component key/path or package-level location. */
  component: string
  code: string
  message: string
  /** Safe, structured file/field diagnostics, when supplied by the component parser. */
  issues?: import('./agent-plugin-pipeline').AgentPluginAuthoringIssue[]
}

/** Contextual resource descriptor. Selection identity is bindingId plus version. */
export interface RuntimeResourceCatalogItem extends RuntimeResourceReference {
  kind: RuntimeResourceKind
  title: string
  description?: I18nText
  icon?: string
  /** Actual resource avatar, including published Assistant avatars. */
  avatar?: TAvatar
  /** Middleware/provider icon; use a category fallback when absent. */
  iconDefinition?: IconDefinition
  /** Related middleware Views for display, not active View instances. */
  views?: RuntimeResourceView[]
  status: RuntimeResourceStatus
  diagnostics: AgentPluginDiagnostic[]
  /** Package components and their individual availability. Plugins are selected as a whole. */
  components: Array<{
    key: string
    kind:
      | 'skill'
      | 'mcp'
      | 'middleware'
      | 'external_xpert'
      | 'assistant_template'
      | 'project_app'
      | 'pipeline_template'
      | 'project_type'
      | 'application'
    title?: string
    description?: string
    status: RuntimeResourceStatus
  }>
}

/** Related View metadata; displaying it neither activates the View nor grants access. */
export interface RuntimeResourceView {
  key: string
  title: string
  description?: I18nText
  icon?: IconDefinition
  /** Feature keys used to associate the View with middleware. */
  requiredFeatures: string[]
}

/** Paginated resource search result in the authorized context. */
export interface RuntimeResourceCatalog {
  items: RuntimeResourceCatalogItem[]
  /** Total matches before pagination. */
  total: number
}

/**
 * Portable extensions["xpertai"] manifest data. References installed capabilities;
 * contains no server code, deployment IDs or credentials.
 */
export interface AgentPluginXpertExtension {
  /** Extension schema version, independent of the Agent Plugins spec version. */
  version: 1 | 2 | 3 | 4
  /** Version 4: independent Pipeline templates applicable to existing project types. */
  pipelineTemplates?: Array<{ key: string; path: string }>
  /** Version 3: optional App catalog entry and host-owned setup for a template in this package. */
  appConfig?: AgentPluginAppConfig
  /** Version 3: independent Project classifications, without workflow or Assistant dependencies. */
  projectTypes?: import('./agent-plugin-project-type').AgentPluginProjectType[]
  /** Version 3: declarative Project applications; contains no server executable entry point. */
  projectApps?: Array<{ key: string; path: string }>
  /** Only assistant is excluded from ChatKit discovery; template availability is independent. */
  role?: AgentPluginRole
  /** Skill-keyed shortcuts. Omitted skills have no command shortcut. */
  commands?: Record<string, AgentPluginCommand>
  /** Version 2: package-contained Assistant DSL; runtime state is never packaged. */
  templates?: Array<{
    key: string
    path: string
    /** Marketplace category identifier for this Assistant template. Defaults to assistant. */
    category?: string
    /** Localized catalog copy; does not change the packaged DSL or skill content. */
    presentation?: {
      title?: I18nText
      description?: I18nText
      pluginDisplayName?: I18nText
    }
  }>
  interface?: {
    displayName?: I18nText
    description?: I18nText
    icon?: string
  }
  /** Presets for already installed middleware providers. */
  middlewares?: Array<{
    key: string
    provider: string
    options?: { [key: string]: JSONValue }
  }>
  /** Logical expert references mapped to published Assistants by the administrator. */
  experts?: Array<{
    key: string
    reference: string
  }>
  /** Authentication dependencies keyed by the exact server name in mcp.json. */
  connectors?: { [serverName: string]: AgentPluginConnectorAuth }
}

/** Portable MCP authorization requirement: generic MCP OAuth or an existing Connector provider. */
export type AgentPluginConnectorAuth =
  | {
      type: 'mcp_oauth'
      scopes?: string[]
      /** OAuth client registration mode; omission uses host defaults. */
      clientRegistration?: 'dynamic' | 'preregistered'
    }
  | {
      type: 'existing'
      provider: string
      /** Resource/audience understood by the Connector provider. */
      resource: string
      scopes?: string[]
    }

/** Host-local authorization binding; never include it in a portable package. */
export interface AgentPluginConnectorBinding {
  bindingId: string
  provider: string
}

/** Administrator-owned resource configuration; deployment-local IDs are allowed here. */
export type RuntimeResourceDefinition =
  | {
      kind: 'agent_plugin'
      packageId: string
      /** Scope installation/configuration. Omitted on legacy workspace bindings. */
      availability?: 'scope'
      /** Portable expert reference to approved, published Assistant ID. */
      experts: { [reference: string]: string }
      /** Direct MCP OAuth server names; must not overlap connectorServers. */
      oauthServers?: string[]
      /** Connector requirements, optionally populated from the package extension. */
      connectorServers?: { [serverName: string]: AgentPluginConnectorAuth }
    }
  | {
      kind: 'middleware'
      provider: string
      options: { [key: string]: JSONValue }
    }
  | {
      kind: 'external_xpert'
      /** Published platform Assistant ID, not a remote Agent URL. */
      xpertId: string
    }

/** Administrator request to configure an installed resource. */
export interface RuntimeResourceBindingInput {
  /** Supersede an existing binding; its conversation selections are not silently rewritten. */
  replacesBindingId?: string
  title: string
  description?: string
  /** Legacy targets; Agent Plugins are visible throughout their installation scope. */
  workspaceIds: string[]
  definition: RuntimeResourceDefinition
}

/** Installed package metadata visible in its organization or inherited from its tenant. */
export interface InstalledAgentPlugin {
  id: string
  name: string
  description?: I18nText
  icon?: string
  version: string
  scope: 'tenant' | 'organization'
  status: 'available' | 'configuration_required' | 'disabled'
  components: Array<{ kind: RuntimeResourceCatalogItem['components'][number]['kind']; name: string }>
  expertReferences: string[]
}

/** Storage faults are distinct from dependency compatibility and installation snapshot changes. */
export type AgentPluginStorageErrorCode =
  | 'AGENT_PLUGIN_STORAGE_MISSING'
  | 'AGENT_PLUGIN_STORAGE_UNREADABLE'
  | 'AGENT_PLUGIN_STORAGE_CORRUPT'
