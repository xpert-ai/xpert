import type { IntegrationFeatureEnum } from './integration.model'
import type { XpertAppRoleDefinition } from './app-role'
import type { ApplicationNotificationDeclaration, ApplicationNotificationSettings } from './notification-delivery.model'
import type { ApprovalProjectRole, ApprovalRule } from './ai/project-pipeline/approval.schema'
import type { JSONValue } from './core.model'
import type { AnalyticsBinding, AnalyticsSourceSummary } from './analytics/analytics-query.model'
import type { AiModelTypeEnum } from './agent'
import type { ModelSelectionMetadata } from './ai/copilot-model.model'
import type { IBasePerTenantAndOrganizationEntityModel } from './base-entity.model'
import type { PluginDependency, PluginMarketplaceCategory } from './plugin'
import type { IconDefinition, I18nObject } from './types'

/** Stable placement scopes declared by plugin application contributions. */
export const PLUGIN_APPLICATION_SCOPE = {
  TENANT: 'tenant',
  ORGANIZATION: 'organization',
  PERSONAL: 'personal'
} as const

/**
 * Lifecycle states persisted for a governed plugin application installation.
 * `degraded` means the installation record exists but one or more managed
 * resources failed the host health check.
 */
export const PLUGIN_APPLICATION_INSTALLATION_STATUS = {
  CONFIGURING: 'configuring',
  INITIALIZING: 'initializing',
  READY: 'ready',
  FAILED: 'failed',
  DEGRADED: 'degraded'
} as const

/**
 * Scope declared by a trusted plugin application contribution.
 *
 * Organization and personal installations remain inside the current organization.
 * Tenant is reserved for discovery until a tenant initializer is implemented.
 */
export type PluginApplicationScope = (typeof PLUGIN_APPLICATION_SCOPE)[keyof typeof PLUGIN_APPLICATION_SCOPE]
export type PluginApplicationInstallationStatus =
  (typeof PLUGIN_APPLICATION_INSTALLATION_STATUS)[keyof typeof PLUGIN_APPLICATION_INSTALLATION_STATUS]

/** Product capability rendered on a plugin application's marketplace detail page. */
export interface PluginMarketplaceAppFeature {
  key: string
  title: string | I18nObject
  description?: string | I18nObject
  icon?: IconDefinition
}

/**
 * Knowledge base resource that the host creates as part of an organization
 * application installation. The plugin declares intent; the host supplies all
 * tenant, organization, workspace, and actor scope.
 */
export interface PluginMarketplaceAppKnowledgebaseConfig {
  key: string
  name: string | I18nObject
  description?: string | I18nObject
  /** Personal installations always create private knowledge bases. */
  permission: 'organization' | 'private'
  /** Maps lowercase file types to declared document-transformer keys supporting that type. */
  documentTransformers?: Record<string, string>
  applicationTags?: string[]
  graphRag?: { enabled: boolean }
}

/** Shared connector declared by a plugin application for its dedicated workspace. */
export interface PluginMarketplaceAppConnectorConfig {
  key: string
  provider: string
  label: string | I18nObject
  description?: string | I18nObject
  optional?: boolean
}

/** Model capabilities required before the host may initialize an application. */
export interface PluginMarketplaceAppModelRequirements {
  primary?: boolean
  embedding?: boolean
  vision?: boolean
  speechToText?: boolean
  /** Exact auxiliary models used by App tools that do not follow the primary model selection. */
  auxiliary?: Array<{ provider: string; model: string; modelType: AiModelTypeEnum }>
  embeddingLabel?: string | I18nObject
  visionLabel?: string | I18nObject
}

export interface PluginMarketplaceAppAssistantDefinition {
  key: string
  templateKey: string
  primaryAgentKey: string
  title?: string | I18nObject
  /** Role keys this Assistant may delegate to; omitted means no role delegation. */
  externalRoleKeys?: string[]
}

/** Portable independent Assistant topology owned by a trusted App. Instance IDs are host-managed. */
export interface PluginMarketplaceAppAssistantSuite {
  version: string
  coordinatorAgentKey: string
  /** Direct coordinator dependencies. Omitted preserves the legacy all-roles topology. */
  coordinatorRoleKeys?: string[]
  /** Published roles, with explicit nested delegation through externalRoleKeys. */
  roles: PluginMarketplaceAppAssistantDefinition[]
  /** Independently published members; explicit instance associations retain their workspace and grant no delegation. */
  standaloneAssistants?: PluginMarketplaceAppAssistantDefinition[]
}

/**
 * Declares how an application obtains its analytics bindings from a model chosen during setup.
 * The host matches each recipe to an analytics field by key. The provider interprets the recipe.
 */
export interface ApplicationAnalyticsSetup {
  kind: 'connection-model'
  providerId: string
  recipes: Record<string, JSONValue>
  /** The host passes this versioned bundle only to the registered provider, never to the renderer. */
  bootstrap?: { key: string; version: string; modes: Array<{ id: string; label: I18nObject }>; bundle: JSONValue }
}

/**
 * Declares one choice an organization makes when configuring an application.
 * The kind determines how the host collects and validates the value. Keep the key stable across
 * versions so existing installations can still resolve their saved selections.
 */
export type ApplicationSetupField =
  /** Named organization members for an application-specific responsibility. */
  | { kind: 'members'; key: string; label: I18nObject; optional?: boolean }
  /** Human decision candidates scoped to this installation and the eventual project. */
  | {
      kind: 'approvers'
      key: string
      label: I18nObject
      projectRoles: ApprovalProjectRole[]
      defaultProjectRoles?: ApprovalProjectRole[]
    }
  /** An authorized analytical query binding for the declared provider. */
  | { kind: 'analytics'; key: string; label: I18nObject; providerId: string; requiredNumericFields?: string[] }

/** An organization's saved configuration for one application, keyed by its declared setup fields. */
export interface OrganizationApplicationSettings {
  /** Submit the revision read from the form so concurrent edits can be detected. Zero denotes an unsaved configuration. */
  revision: number
  members: Record<string, string[]>
  queries: Record<string, AnalyticsBinding>
  /** Human approval selections keyed by the application’s stable field identifiers. */
  approvals?: Record<string, ApprovalRule>
}

/**
 * Host response for initializing or editing an application in the current organization.
 * It pairs saved values with the members and sources available to the caller. When model setup
 * is offered, the client can also obtain query bindings by previewing a model.
 */
export interface OrganizationApplicationSetupForm {
  modelSetup?: {
    kind: 'connection-model'
    bootstrap?: { modes: Array<{ id: string; label: I18nObject }>; version: string }
  }
  settings: OrganizationApplicationSettings
  users: Array<{ id: string; label: string }>
  groups?: Array<{ id: string; label: string }>
  sources: AnalyticsSourceSummary[]
}

/**
 * Installation metadata a project plugin can use to resolve the coordinator, role Assistants
 * and organization settings for its application. Callers still check access to each resource they use.
 */
export interface ProjectApplicationBindings {
  coordinatorId: string
  roles: Record<string, string>
  settings: OrganizationApplicationSettings
}

/**
 * Declarative, host-owned initialization contract for a trusted plugin App.
 * The host executes this contract from a loaded native contribution or a verified installed Agent Plugin.
 */
export interface PluginMarketplaceAppConfig {
  /** Additional platform plugins required by this application, beyond the owning plugin. */
  pluginDependencies?: PluginDependency[]
  /** Required system services. Omission preserves installations without managed bindings. */
  systemIntegrations?: PluginMarketplaceAppSystemIntegrationConfig[]
  notifications?: ApplicationNotificationDeclaration
  /** Explicit public binding contract; the owning App retains shared resource lifecycle. */
  resources?: {
    knowledgebases?: { exports?: string[]; imports?: string[] }
  }
  /** A single scope or ordered choices. The first choice is the backward-compatible default. */
  scope: PluginApplicationScope | PluginApplicationScope[]
  assistantTemplateKey: string
  assistantSuite?: PluginMarketplaceAppAssistantSuite
  /** Fields the host presents when an organization initializes or edits this application. */
  organizationSetup?: ApplicationSetupField[]
  /** Optional model-based setup for the analytics fields declared in organizationSetup. */
  analyticsSetup?: ApplicationAnalyticsSetup
  workspace: {
    mode: 'dedicated'
    name: string | I18nObject
    description?: string | I18nObject
    /** New app workspaces are private. Legacy 'organization' is accepted but does not grant sharing. */
    sharing?: 'private' | 'organization'
  }
  knowledgebases?: PluginMarketplaceAppKnowledgebaseConfig[]
  connectors?: PluginMarketplaceAppConnectorConfig[]
  modelRequirements?: PluginMarketplaceAppModelRequirements
  presentation?: {
    tagline?: string | I18nObject
    longDescription?: string | I18nObject
    developer?: string
    screenshots?: string[]
    features?: PluginMarketplaceAppFeature[]
    useCases?: Array<string | I18nObject>
    dataScope?: string | I18nObject
    initializationSummary?: string | I18nObject
    initializationSteps?: Array<string | I18nObject>
  }
  entry?: {
    type: 'assistant-chat'
  }
}

/**
 * Trusted application metadata attached to an Assistant template after the
 * host resolves an explicit `assistantTemplateKey` link from an authorized plugin.
 */
export interface PluginTemplateApplicationSummary {
  id: string
  pluginName: string
  appName: string
  displayName: string | I18nObject
  description?: string | I18nObject
  icon?: IconDefinition
  color?: string
  scope: PluginApplicationScope
  assistantTemplateKey: string
  /** Canonical host-resolved entry template ID when it differs from the native plugin namespace. */
  templateId?: string
  config: PluginMarketplaceAppConfig
}

/**
 * Persisted control-plane record for one plugin application in one declared
 * scope. Managed resource identifiers are retained so health checks and
 * retries never need to rediscover resources by display name.
 */
export interface IPluginApplicationInstallation extends IBasePerTenantAndOrganizationEntityModel {
  pluginName: string
  appName: string
  /** Actual scope selected for this installation, independent of the App declaration. */
  declaredScope: PluginApplicationScope
  ownerUserId?: string | null
  scopeKey: string
  status: PluginApplicationInstallationStatus
  pluginVersion?: string | null
  templateId?: string | null
  templateVersion?: string | null
  operationId?: string | null
  workspaceId?: string | null
  xpertId?: string | null
  knowledgebaseIds?: string[] | null
  resourceRefs?: Record<string, string> | null
  errorCode?: string | null
  errorMessage?: string | null
}

/** Host-authorized model choice returned by application initialization preflight. */
export interface PluginApplicationModelOption extends ModelSelectionMetadata {
  id: string
  copilotId: string
  model: string
  label: string | I18nObject
  modelType: AiModelTypeEnum
}

/** Authorized source configuration. Credentials are never included in App preflight. */
export interface PluginApplicationToolsetOption {
  id: string
  name: string
  workspaceName?: string
}

/** A deduplicated builtin toolset dependency across the App's Assistant templates. */
export interface PluginApplicationToolsetRequirement {
  key: string
  pluginName: string
  provider: string
  instanceName?: string
  label: string | I18nObject
  providerAvailable: boolean
  options: PluginApplicationToolsetOption[]
  /** Existing managed configuration; omitted when the administrator must choose a source. */
  configuredToolsetId?: string
}

/** Selects a source configuration; the host owns the target Workspace and instance name. */
export interface PluginApplicationToolsetSelection {
  key: string
  toolsetId: string
}

/** Readiness state for an application's managed shared connector binding. */
export type PluginApplicationConnectorStatus =
  /** No binding exists yet in the application's workspace. */
  | 'not_configured'
  /** OAuth or connection handshake is in progress. */
  | 'pending'
  /** Active shared binding ready for runtime use. */
  | 'active'
  /** Stored credentials expired and require reconnection. */
  | 'expired'
  /** Last connection or refresh attempt failed. */
  | 'error'
  /** Binding exists but its credentials were disconnected. */
  | 'disconnected'

/** Readiness projection for one shared connector declared or referenced by an application. */
export interface PluginApplicationConnectorRequirement {
  key: string
  provider: string
  label: string | I18nObject
  description?: string | I18nObject
  optional: boolean
  providerAvailable: boolean
  status: PluginApplicationConnectorStatus
  bindingId?: string | null
  workspaceId?: string | null
  profile?: Record<string, unknown> | null
}

/** Read model used by marketplace cards to render installation health and actions. */
export interface PluginApplicationStatusSummary {
  appId: string
  installationScope?: PluginApplicationScope
  status: PluginApplicationInstallationStatus | 'not_installed'
  initializationAccess?: 'allowed' | 'organization_required' | 'role_required' | 'unsupported'
  installationId?: string
  workspaceId?: string | null
  xpertId?: string | null
  assistantSlug?: string | null
  errorCode?: string | null
  errorMessage?: string | null
  /** Only an unactivated configuration can be explicitly discarded. */
  canDiscardConfiguration?: boolean
}

/** Marketplace metadata paired with a trusted plugin App contribution. */
export interface PluginApplicationCatalogMetadata {
  category?: PluginMarketplaceCategory
  subcategory?: string
  featured?: boolean
  tags: string[]
  updatedAt?: string
}

/** Card-sized App definition and scoped runtime status for marketplace discovery. */
export interface PluginApplicationCatalogItem {
  application: PluginTemplateApplicationSummary
  status: PluginApplicationStatusSummary
  marketplace: PluginApplicationCatalogMetadata
}

export type PluginApplicationDocumentTransformerSelection = {
  transformerType: string
  transformerIntegration: string
}

export type PluginMarketplaceAppSystemIntegrationConfig =
  | {
      /** A connection to an integration provider. */
      kind: 'integration'
      key: string
      /** Allowed integration strategy providers. */
      provider?: string | string[]
      /** Required integration feature flags. */
      features?: IntegrationFeatureEnum[]
      label: string | I18nObject
      description?: string | I18nObject
      optional?: boolean
    }
  | {
      /** A document processor and its authorized connection. */
      kind: 'document-transformer'
      key: string
      /** Required supported file types (defaults to ['pdf'] when omitted). */
      fileTypes?: string[]
      /** Require image/OCR text extraction capability (`meta.providesImageText === true`). */
      providesImageText?: boolean
      label: string | I18nObject
      description?: string | I18nObject
      optional?: boolean
    }

export type PluginApplicationSystemIntegrationOption =
  | {
      /** A connection to an integration provider. */
      kind: 'integration'
      integrationId: string
      name: string
      provider: string
    }
  | ({
      /** A document processor and its authorized connection. */
      kind: 'document-transformer'
      name: string
      provider: string
    } & PluginApplicationDocumentTransformerSelection)

export type PluginApplicationSystemIntegrationSelection =
  | {
      /** A connection to an integration provider. */
      kind: 'integration'
      integrationId: string
    }
  | ({
      /** A document processor and its authorized connection. */
      kind: 'document-transformer'
    } & PluginApplicationDocumentTransformerSelection)

export interface PluginApplicationSystemIntegrationRequirement {
  key: string
  kind: PluginMarketplaceAppSystemIntegrationConfig['kind']
  label: string | I18nObject
  description?: string | I18nObject
  optional: boolean
  options: PluginApplicationSystemIntegrationOption[]
  selected?: PluginApplicationSystemIntegrationSelection
}

/**
 * Server-computed initialization readiness. Clients may select only model/toolset IDs
 * returned here and cannot provide tenant, organization, or workspace scope.
 */
export interface PluginApplicationPreflight {
  systemIntegrationRequirements?: PluginApplicationSystemIntegrationRequirement[]
  supported: boolean
  scope: PluginApplicationScope
  canInitialize: boolean
  reason?:
    | 'organization_scope_required'
    | 'role_required'
    | 'scope_not_supported'
    | 'primary_model_required'
    | 'embedding_model_required'
    | 'vision_model_required'
    | 'speech_to_text_model_required'
    /** No eligible required system integration is available in the current organization. */
    | 'system_integration_required'
    | 'toolset_provider_required'
    | 'toolset_configuration_required'
    | 'connector_provider_required'
    | 'connector_configuration_required'
  primaryModels: PluginApplicationModelOption[]
  embeddingModels: PluginApplicationModelOption[]
  visionModels: PluginApplicationModelOption[]
  speechToTextModels?: PluginApplicationModelOption[]
  /** Governed Primary-role default when it is present in primaryModels. */
  defaultPrimaryModelId?: string | null
  /** Organization Embedding-role default when it is present in embeddingModels. */
  defaultEmbeddingModelId?: string | null
  /** Organization Primary-role default when it is vision-capable and present in visionModels. */
  defaultVisionModelId?: string | null
  primaryModelAvailable: boolean
  /** Requirements for the remaining initialization work. */
  modelRequirements: PluginMarketplaceAppModelRequirements
  toolsetRequirements?: PluginApplicationToolsetRequirement[]
  connectorRequirements?: PluginApplicationConnectorRequirement[]
}

/** Complete application detail assembled from trusted plugin metadata and scoped runtime state. */
export interface PluginApplicationCompositionItem {
  key: string
  kind: 'assistant' | 'workspace' | 'knowledgebase'
  role?: 'primary' | 'specialist' | 'standalone'
  templateKey?: string
  title: string | I18nObject
}

export interface PluginApplicationDetail {
  /** Eligible responsibilities for authorized organization setup only. */
  roleChoices?: Record<string, Pick<XpertAppRoleDefinition, 'key' | 'title'>[]>
  /** Selected or proposed responsibilities and the expected current appointment by composition key. */
  roleAssignments?: Record<string, { roleKey: string | null; appointmentId: string | null }>
  canUpdate?: boolean
  composition: PluginApplicationCompositionItem[]
  application: PluginTemplateApplicationSummary
  status: PluginApplicationStatusSummary
  preflight: PluginApplicationPreflight
}

/**
 * Clients select a declared installation scope; identity and target resource IDs
 * are derived exclusively from the authenticated request context.
 */
export interface PluginApplicationInitializeInput {
  systemIntegrations?: Record<string, PluginApplicationSystemIntegrationSelection>
  /** Selected or proposed responsibilities and the expected current appointment by composition key. */
  roleAssignments?: Record<string, { roleKey: string | null; appointmentId: string | null }>
  notifications?: ApplicationNotificationSettings
  /** Selections from the organization's setup form, including the revision the caller edited. */
  organizationSettings?: OrganizationApplicationSettings
  installationScope?: PluginApplicationScope
  pluginName: string
  appName: string
  /** Dynamic primary purpose, mutually exclusive with a specific primary model ID. */
  primaryModelRole?: import('./ai/default-model-role').LlmDefaultRole
  primaryModelId?: string
  embeddingModelId?: string
  visionModelId?: string
  speechToTextModelId?: string
  toolsets?: PluginApplicationToolsetSelection[]
  operationId: string
}

/** Prepares or discards configuration in the current request scope; never accepts a Workspace ID. */
export interface PluginApplicationSetupInput {
  installationScope?: PluginApplicationScope
  pluginName: string
  appName: string
}

/** Binds a configured instance already saved in the application's prepared Workspace. */
export interface PluginApplicationBindToolsetInput extends PluginApplicationSetupInput {
  key: string
  toolsetId: string
}

/** Binds a shared connector already created in the application's dedicated Workspace. */
export interface PluginApplicationBindConnectorInput extends PluginApplicationSetupInput {
  key: string
  bindingId: string
}

/** Validate portable metadata without inferring a scope from names or presentation text. */
export function getPluginApplicationScopes(value: unknown): PluginApplicationScope[] {
  const values = Array.isArray(value) ? value : [value]
  if (!values.length || !values.every(isPluginApplicationScope)) return []
  return [...new Set(values)]
}

export function isPluginApplicationScope(value: unknown): value is PluginApplicationScope {
  return value === 'organization' || value === 'personal' || value === 'tenant'
}

/** A scoped, durable release; clients never select resource IDs or template versions. */
export interface PluginApplicationUpdateInput extends PluginApplicationSetupInput {
  operationId: string
  resume?: boolean
}
export interface PluginApplicationUpdateProgress {
  operationId: string
  status: 'running' | 'failed' | 'completed'
  updatedAt: string
  errorCode: 'UPDATE_FAILED' | null
  completed: number
  total: number
  entries: Array<{ key: string; stage: 'pending' | 'preparing' | 'prepared' | 'binding' | 'publishing' | 'published' }>
}
