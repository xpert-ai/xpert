import type { UsageManagementMethods } from './usage/management'
import type { Announcement, NotificationSnapshot, UserNotification } from '@xpert-ai/contracts'
import type { PluginLibrary } from './plugin-library-types'
import type { CertificateCheck, ConnectionUrlField } from './connection/certificate-types'
import type { BotActivity, DesktopLastSession, SidebarState, SidebarUpdate } from './assistant-list-types'
import type {
  ShellSettings,
  ShellResult,
  ShellPreparationRequest,
  ShellPreparation,
  ShellPolicy
} from '@xpert-ai/contracts'
import type { ToolOutputAttachmentPreview, ToolOutputImageAttachment } from '@xpert-ai/chatkit-types'
import type { Locale, MessageParams } from './i18n'
import type { AppearanceConfig } from './appearance-types'
import type {
  AssistantProfile,
  ProfileConversation,
  ProfileViewSession,
  ProfileViewRequest
} from './assistant-profile-types'
import type { XpertExtensionViewManifest } from '@xpert-ai/contracts'

export type AgentDockTarget = { kind: 'assistant'; id: string; threadId: string | null } | { kind: 'group'; id: string }
export interface AgentDockPreferences {
  enabled: boolean
  edge: 'left' | 'right'
  autoHide: boolean
  placement: 'window' | 'screen'
  display: string
  strip: boolean
  results: boolean
  size: number
}
export interface ActivityIslandPreferences {
  enabled: boolean
  idle: boolean
  external: boolean
  haptics: boolean
  width: number
  height: number
}
export interface DockChoices {
  scope: string | null
  entries: { token: string; name: string; glyph: string; image: string | null; selected: boolean }[]
}
export interface ConnectionConfig {
  activityIsland?: ActivityIslandPreferences
  agentDock?: AgentDockPreferences
  locale: Locale
  apiUrl: string
  webUrl: string
  frameUrl: string
  allowUntrustedCertificates?: boolean
  theme: 'light' | 'dark' | 'system'
  appearance?: AppearanceConfig
}
export interface Profile {
  user: {
    id: string
    name: string
    tenantId: string | null
    avatarUrl: string | null
    preferredLanguage?: Locale | null
  }
  organizations: { id: string; name: string; imageUrl?: string | null }[]
  organizationId: string | null
}
export interface ProjectPosition {
  id: string
  tab: string
  tasks?: string
  settings?: string
}
export interface DesktopNavigation {
  tab: 'experts' | 'groups' | 'projects'
  workspaceId: string
  groupId?: string
  project?: {
    id: string
    chat?: { assistantId: string; conversationId?: string; threadId?: string; executionId?: string }
  }
  projects: ProjectPosition[]
}
export interface AppState {
  navigation?: DesktopNavigation
  config: ConnectionConfig
  needsComputerSetup: boolean
  needsLanguageSelection: boolean
  connectionDefaults: Pick<ConnectionConfig, 'apiUrl' | 'webUrl' | 'frameUrl'>
  profile: Profile | null
  localLoginAvailable: boolean
}
export interface Bot {
  avatar?: import('@xpert-ai/contracts').TAvatar | null
  assistantId?: string
  workspaceId?: string
  businessArea?: { id: string; name: string } | null
  id: string
  createdAt?: string | null
  name: string
  description: string
  avatarUrl: string | null
  avatarEmoji: { id: string; unified: string | null } | null
}
export type HostResult<T> =
  | { ok: true; value: T }
  | {
      ok: false
      message: string
      status: number
      key?: string
      params?: MessageParams
      errorCode?: 'RUNTIME_DRAINING' | 'RUNTIME_NOT_READY'
      retryAfterMs?: number
    }
export interface DesktopShellState {
  platform?: string
  policy: ShellPolicy
  available: boolean
  enabled: boolean
  connected: boolean
  deviceId: string | null
  settings: ShellSettings | null
  errorCode: string | null
}
export interface DesktopShellGrant {
  id: string
  expiresAt: number
  threadId: string | null
}
export interface WorkbenchSessionInput {
  botId: string
  target: 'assistant.conversation' | 'assistant.project' | 'workbench.view'
  /** Current host-resolved Assistant for project navigation; the server checks project access. */
  assistantId?: string
  conversationId?: string
  projectId?: string
  threadId?: string
  source?: import('./workbench-entry').WorkbenchNavigation
  sourceAssistantId?: string
  projectEntry?: { projectId: string; assistantId: string; organizationId: string }
}
export interface WorkbenchSession {
  assistantId: string
  projectId: string | null
  threadId: string | null
  conversationId?: string
  secret: string
  organizationId?: string
}
export interface HostMethods extends UsageManagementMethods {
  notificationPreferences: {
    input: void
    output: import('@xpert-ai/contracts').OutputPreferenceForm
  }

  notificationSavePreference: { input: import('@xpert-ai/contracts').OutputPreference; output: { saved: boolean } }
  notificationSnapshot: { input: void; output: NotificationSnapshot | null }
  notificationRefresh: { input: void; output: NotificationSnapshot | null }
  notificationDismiss: { input: string; output: { dismissed: true } }
  notificationAnnouncement: { input: string; output: Announcement }
  notificationHistory: { input: number; output: { items: Announcement[]; total: number } }
  notificationList: { input: number; output: { items: UserNotification[]; hasMore: boolean; nextOffset: number } }
  notificationRead: {
    input: string
    output: { read: true; items?: import('@xpert-ai/contracts').AgentOutputItem[]; notification?: UserNotification }
  }
  restoreSession: { input: undefined; output: DesktopLastSession | null }
  rememberNavigation: { input: { scope: string; navigation: DesktopNavigation }; output: void }
  rememberSession: { input: { scope: string; session: DesktopLastSession }; output: void }
  bosiOnboarding: { input: undefined; output: import('@xpert-ai/contracts').BosiOnboardingCatalog }
  bosiChoose: {
    input: import('@xpert-ai/contracts').BosiOnboardingChoice
    output: import('@xpert-ai/contracts').BosiOnboardingCatalog
  }
  bosiConnect: {
    input: { provider: string }
    output: {
      attemptId: string
      target: { target: 'bosi.connector.connect'; workspaceId: string; bindingId: string; organizationId: string }
    }
  }
  bosiCheckConnection: { input: { attemptId: string }; output: { status: 'connected' | 'pending' } }
  bosiSetup: {
    input: { capabilities?: import('@xpert-ai/contracts').BosiCapability[] }
    output: import('@xpert-ai/contracts').BosiSetup
  }
  createBosi: {
    input: { capabilities: import('@xpert-ai/contracts').BosiCapability[]; modelId: string }
    output: import('@xpert-ai/contracts').BosiSetup
  }
  bosiWelcome: { input: undefined; output: import('@xpert-ai/contracts').BosiSetup }
  bosiWorkspace: { input: undefined; output: { id: string; name: string } }
  bosiConnections: { input: { workspaceId: string }; output: { id: string; name: string; connected: boolean }[] }
  assistantAppearance: {
    input: { botId: string }
    output: { canEdit: boolean; revision: string; name: string; avatar: import('@xpert-ai/contracts').TAvatar }
  }
  saveAssistantAppearance: {
    input: { botId: string; revision: string; name: string; avatar: import('@xpert-ai/contracts').TAvatar }
    output: { id: string }
  }
  uploadAssistantAvatar: { input: { botId: string; data: string }; output: { url: string } }
  assistantPetCatalog: {
    input: { botId: string }
    output: { id: string; label: string; spriteVersionNumber?: 1 | 2 }[]
  }
  uploadAssistantPet: { input: { botId: string; data: string }; output: { url: string } }
  assistantPetAsset: { input: { botId: string; petId: string }; output: { src: string } }
  usageMembership: { input: undefined; output: import('./usage/types').UsageMembership | null }
  usagePeriods: { input: undefined; output: import('./usage/types').UsagePeriod[] }
  usageOverview: { input: import('./usage/types').UsageQuery; output: import('./usage/types').UsageOverview }
  usageSummaries: {
    input: import('./usage/types').UsageQuery & { take: number; skip: number }
    output: { items: import('./usage/types').UsageSummary[]; total: number }
  }
  usageEntries: {
    input: import('./usage/types').UsageQuery & {
      group: import('./usage/types').UsageGroup
      take: number
      skip: number
    }
    output: { items: import('./usage/types').UsageEntry[]; nextSkip: number | null }
  }
  checkConnectionCertificates: { input: Pick<ConnectionConfig, ConnectionUrlField>; output: CertificateCheck[] }
  pluginLibrary: { input: undefined; output: PluginLibrary }
  organizationPluginAccess: { input: string; output: boolean }
  installOrganizationPlugin: {
    input: { organizationId: string; url: string; ref: string; subdirectory?: string }
    output: { name: string; existing: boolean }
  }
  installOrganizationPluginZip: {
    input: { organizationId: string; bytes: Uint8Array<ArrayBuffer> }
    output: HostMethods['installOrganizationPlugin']['output']
  }
  workspaceConnectors: { input: WorkspaceTarget; output: WorkspaceConnectorItem[] }
  connectWorkspaceApiKey: {
    input: WorkspaceTarget & { provider: string; methodId: string; values: Record<string, string> }
    output: { connected: boolean }
  }
  disconnectWorkspaceConnector: { input: WorkspaceTarget & { bindingId: string }; output: void }
  skillCatalog: {
    input: WorkspaceTarget & { search: string; offset: number }
    output: { items: SkillCatalogItem[]; total: number }
  }
  installWorkspaceSkill: { input: WorkspaceTarget & { indexId: string }; output: { installed: boolean } }

  preparePluginConnection: {
    input: { assistantId: string; provider: string }
    output: { success: true; data: { assistantId: string; bindingId: string } } | { success: false; code: string }
  }
  pluginConnection: {
    input: { assistantId: string; bindingId: string }
    output: {
      connected: boolean
      target: { target: 'workspace.connector.connect'; assistantId: string; bindingId: string; organizationId: string }
    }
  }
  startPluginConnection: {
    input: HostMethods['pluginConnection']['input']
    output:
      | { status: 'connected' }
      | { status: 'pending'; attemptId: string; target: HostMethods['pluginConnection']['output']['target'] }
  }
  checkPluginConnection: {
    input: { attemptId: string }
    output: { status: 'pending' | 'connected' }
  }
  cancelPluginConnection: { input: { attemptId: string }; output: { status: 'cancelled' } }
  botProfile: { input: string; output: AssistantProfile }
  assistantTriggers: { input: { botId: string }; output: import('@xpert-ai/contracts').AssistantTriggerSettings }
  saveAssistantTrigger: {
    input: { botId: string; change: import('@xpert-ai/contracts').AssistantTriggerMutation }
    output: { saved: boolean }
  }
  validateAssistantTrigger: { input: HostMethods['saveAssistantTrigger']['input']; output: { valid: boolean } }
  beginAssistantTriggerQr: {
    input: { botId: string; provider: string }
    output: import('@xpert-ai/contracts').TIntegrationQrSession
  }
  pollAssistantTriggerQr: {
    input: { botId: string; provider: string; session: string }
    output: import('@xpert-ai/contracts').TIntegrationQrResult
  }
  completeAssistantTriggerQr: {
    input: HostMethods['pollAssistantTriggerQr']['input']
    output: import('@xpert-ai/contracts').TWorkflowTriggerConnectionStatus
  }
  cancelAssistantTriggerQr: { input: HostMethods['pollAssistantTriggerQr']['input']; output: void }
  assistantTriggerOptions: {
    input: { botId: string; provider: string; field: string }
    output: { value: string; label: string; disabled: boolean }[]
  }
  assistantTriggerManageUrl: { input: { botId: string }; output: { url: string } }
  botConversations: { input: { botId: string; page: number }; output: { items: ProfileConversation[]; total: number } }
  botProfileViews: { input: string; output: XpertExtensionViewManifest[] }
  assistantSharingAvailable: { input: string; output: boolean }
  workbenchHostAction: {
    input: {
      commandKey: 'workbench.host.action'
      botId: string
      assistantId: string
      viewKey: string
      projectId?: string | null
      payload: unknown
    }
    output: unknown
  }
  workbenchInboxConversation: { input: { assistantId: string; viewKey: string; payload: unknown }; output: unknown }
  personalInboxViews: { input: void; output: XpertExtensionViewManifest[] }
  projectDirectory: { input: { organizationId: string }; output: import('@xpert-ai/contracts').ProjectDirectoryItem[] }
  projectDirectoryPreferences: {
    input: { organizationId: string }
    output: import('./projects/project-directory-model').ProjectDirectoryPreferences
  }
  saveProjectDirectoryPreferences: {
    input: {
      organizationId: string
      preferences: import('./projects/project-directory-model').ProjectDirectoryPreferences
    }
    output: import('./projects/project-directory-model').ProjectDirectoryPreferences
  }
  projectCreationTypes: {
    input: { organizationId: string }
    output: import('./projects/project-setup').ProjectChoice[]
  }
  projectSetupOptions: {
    input: { organizationId: string; projectType: import('@xpert-ai/contracts').XpertProjectTypeRef }
    output: import('./projects/project-setup').SetupOptions
  }
  previewProjectSetup: {
    input: import('./projects/project-setup').CreationDetails &
      import('@xpert-ai/contracts').ProjectSetupNewPreviewInput
    output: import('@xpert-ai/contracts').ProjectSetupPreview
  }
  createProjectWithSetup: {
    input: import('./projects/project-setup').CreationDetails & import('@xpert-ai/contracts').ProjectSetupCreateInput
    output: import('@xpert-ai/contracts').ProjectSetupCreateResult
  }
  createProject: {
    input: import('./projects/project-setup').CreationDetails & {
      projectType?: import('@xpert-ai/contracts').XpertProjectTypeRef
    }
    output: import('@xpert-ai/contracts').ProjectDirectoryItem
  }
  chatProjectTypes: {
    input: { organizationId: string; botId: string; assistantId: string }
    output: import('@xpert-ai/contracts').XpertProjectTypeCatalog
  }
  chatProjectTeam: {
    input: HostMethods['chatProjectTypes']['input']
    output: import('../../../libs/utils/application-project-team').ApplicationProjectTeam & {
      projectType: import('@xpert-ai/contracts').XpertProjectTypeRef
    }
  }
  createChatProject: {
    input: HostMethods['chatProjectTypes']['input'] & {
      name: string
      projectType: import('@xpert-ai/contracts').XpertProjectTypeRef
      kind: 'general' | 'application'
      xpertIds?: string[]
    }
    output: { id: string }
  }
  previewApplicationProject: {
    input: { botId: string; assistantId: string; projectId?: string | null; viewKey: string }
    output:
      | { ok: true; organizationId: string; team: HostMethods['chatProjectTeam']['output'] }
      | {
          ok: false
          result: {
            success: false
            code: 'busy' | 'context_changed' | 'forbidden' | 'unavailable'
            message?: string
          }
        }
  }
  createApplicationProject: {
    input: {
      organizationId: string
      botId: string
      assistantId: string
      projectId?: string | null
      viewKey: string
      name: string
      projectType: import('@xpert-ai/contracts').XpertProjectTypeRef
      xpertIds: string[]
    }
    output: import('@xpert-ai/contracts').ProjectDirectoryItem
  }
  projectPage: {
    input: import('./projects/project-types').ProjectScope
    output: import('./projects/project-types').ProjectPageData
  }
  setProjectDefaultAssistant: {
    input: import('./projects/project-types').ProjectScope & { assistantId: string }
    output: { assistantId: string }
  }
  projectConversations: {
    input: import('./projects/project-types').ProjectScope
    output: import('./projects/project-types').ProjectConversation[]
  }
  projectConversation: {
    input: import('./projects/project-types').ProjectScope & { conversationId: string }
    output: import('./projects/project-types').ProjectConversation
  }
  projectExpert: { input: { organizationId: string; projectId: string; assistantId: string }; output: Bot }
  projectChatSession: {
    input: { organizationId: string; projectId: string; assistantId: string }
    output: { secret: string; organizationId: string }
  }
  resolveWorkbenchEntry: {
    input: import('./workbench-entry').WorkbenchNavigation
    output: import('./workbench-entry').ResolvedWorkbenchTarget
  }
  projectContentViews: {
    input: import('./projects/project-types').ProjectScope
    output: XpertExtensionViewManifest[]
  }
  projectContentCommand: {
    input: { sessionId: string; commandKey: string; payload: unknown }
    output: import('./projects/project-view-types').ContentCommandResult
  }
  projectViewManifest: {
    input: import('./projects/project-types').ProjectScope & { viewKey: string }
    output: XpertExtensionViewManifest
  }
  openProjectView: {
    input: import('./projects/project-types').ProjectScope & { viewKey: string; content?: boolean }
    output: ProfileViewSession
  }
  closeProjectView: { input: string; output: { closed: boolean } }
  projectViewRequest: { input: import('./projects/project-view-types').ProjectViewRequest; output: unknown }
  projectViewCommand: {
    input: { sessionId: string; commandKey: string; payload: unknown }
    output: import('./projects/project-view-types').ProjectViewNavigation
  }
  organizationEntry: { input: string; output: { allowed: boolean; show: boolean } }
  openApplicationView: { input: { organizationId: string; mode: 'setup' | 'discover' }; output: ProfileViewSession }
  closeApplicationView: { input: string; output: { closed: boolean } }
  applicationViewRequest: { input: ProfileViewRequest; output: unknown }
  openProfileView: {
    input: { botId: string; viewKey: string } | { scope: 'personal-inbox'; viewKey: string }
    output: ProfileViewSession
  }
  closeProfileView: { input: string; output: { closed: boolean } }
  profileViewRequest: { input: ProfileViewRequest; output: unknown }
  workbenchSession: { input: WorkbenchSessionInput; output: WorkbenchSession }
  /**
   * Request source Artifact grant management through the authenticated host.
   * The main process rechecks the Assistant, source Project, View manifest and account generation.
   * Login credentials stay in the host; this bridge does not grant access by itself.
   */
  manageArtifactGrant: {
    input: {
      /** Local Desktop bot whose current Assistant must match hostId. */
      botId: string
      /** Published Assistant hosting the source authoring View. */
      hostId: string
      /** Server-declared View key; its manifest must permit the requested grant action. */
      viewKey: string
      /** Untrusted remote command payload; the main process and server validate it before use. */
      payload: unknown
    }
    /** Domain action response only; authentication and authorization failures may reject the IPC call. */
    output: { success: boolean; data?: unknown }
  }

  sidebarState: { input: undefined; output: SidebarState }
  updateSidebar: { input: SidebarUpdate; output: SidebarState }
  botActivity: { input: { refresh?: boolean } | undefined; output: BotActivity[] }
  botConversation: {
    input: { botId: string; threadId: string }
    output: { id: string; title: string | null; threadId: string | null }
  }
  markBotRead: { input: { botId: string; threadId: string }; output: { read: boolean } }
  markAllBotRead: { input: string; output: SidebarState }
  assistantManagement: {
    input: { botId: string }
    output: { canManage: false } | { canManage: true; name: string; archived: boolean }
  }
  archiveAssistant: {
    input: { botId: string }
    output: { archived: true; triggerCleanupComplete: boolean }
  }
  deleteAssistant: { input: { botId: string; confirmation: string }; output: { deleted: true } }
  assistantConfiguration: {
    input: { botId: string; capabilities?: string[] }
    output: import('./assistant-settings/types').AssistantSettings
  }
  assistantTemplateSetup: { input: { botId: string }; output: import('@xpert-ai/contracts').AssistantTemplateSetup }
  templateActivity: { input: { botId: string }; output: import('@xpert-ai/contracts').TemplateActivity }
  readTemplateActivity: {
    input: { botId: string; keys: string[] }
    output: import('@xpert-ai/contracts').TemplateActivity
  }
  updateAssistantTemplateSetup: {
    input: { botId: string; update: import('@xpert-ai/contracts').TemplateSetupUpdate }
    output: import('@xpert-ai/contracts').AssistantTemplateSetup
  }
  updateAssistantTemplateRoutine: {
    input: { botId: string; key: string; update: { enabled: boolean; expression: string; timeZone: string } }
    output: import('@xpert-ai/contracts').TemplateRoutineStatus[]
  }
  saveAssistantConfiguration: {
    input: {
      botId: string
      revision: string
      prompt: string
      modelId: string
      capabilities: string[]
      realtimeVoice?: import('./catalog-types').VoiceSelection
    }
    output: { botId: string }
  }
  editBot: { input: { botId: string; name?: string; description: string }; output: { botId: string } }
  duplicateBot: { input: { botId: string; name: string }; output: { botId: string } }
  shellConfigure: { input: ShellSettings; output: DesktopShellState }
  shellPrepare: { input: ShellPreparationRequest; output: ShellPreparation }
  shellDecide: { input: { id: string; decision: 'approve' | 'reject' }; output: { accepted: boolean } }
  shellPolicy: { input: ShellPolicy; output: DesktopShellState }
  shellState: { input: undefined; output: DesktopShellState }
  shellEnable: { input: ShellSettings; output: DesktopShellState }
  shellDisable: { input: undefined; output: DesktopShellState }
  shellBind: { input: { assistantId: string; threadId: string | null }; output: DesktopShellGrant }
  shellUnbind: { input: string; output: { revoked: boolean } }
  shellOperations: { input: undefined; output: ShellResult[] }
  shellCancel: { input: string; output: ShellResult }
  state: { input: undefined; output: AppState }
  finishComputerSetup: { input: undefined; output: AppState }
  confirmInitialLanguage: { input: Locale; output: AppState }
  refreshProfile: { input: undefined; output: AppState }
  configure: { input: ConnectionConfig; output: AppState }
  login: { input: { email: string; password: string }; output: AppState }
  loginLocal: { input: undefined; output: AppState }
  authOptions: { input: void; output: import('./auth-types').AuthOptions }
  signup: { input: import('./auth-types').SignupInput; output: void }
  requestPassword: { input: { email: string }; output: void }
  resetPassword: { input: { link: string; password: string; confirmPassword: string }; output: void }
  loginSso: { input: { provider: string }; output: AppState }
  cancelSso: { input: void; output: void }
  selectOrganization: { input: string; output: AppState }
  listGroups: { input: undefined; output: import('./groups/types').GroupSummary[] }
  groupCandidates: { input: undefined; output: import('./groups/types').GroupCandidate[] }
  createGroup: { input: { title: string; assistantId: string }; output: { id: string; title: string } }
  groupPreference: { input: { id: string; key: 'pinned' | 'archived'; value: boolean }; output: unknown }
  listBots: { input: undefined; output: Bot[] }
  listBotPage: { input: string | undefined; output: { bots: Bot[]; next: string | null; awaitingSavedBot: boolean } }
  voiceCapability: { input: { botId: string; assistantId?: string }; output: { enabled: boolean } }
  voiceStart: {
    input: { botId: string; assistantId: string; threadId: string | null; originMode: 'web' | 'desktop' }
    output: {
      sessionId: string
      conversationId: string
      threadId: string
      assistantId: string
      url: string
      ticket: string
    }
  }
  voiceEnd: {
    input: { threadId: string; sessionId: string }
    output: { ended: boolean; call?: import('@xpert-ai/chatkit-types').CompletedVoiceCall }
  }
  chatSession: {
    input: string | { scope: { kind: 'conversation'; conversationId: string } }
    output: { secret: string; organizationId: string }
  }
  toolOutputPreview: {
    input: Pick<ToolOutputImageAttachment, 'artifactId' | 'artifactVersionId' | 'sha256' | 'mimeType'>
    output: ToolOutputAttachmentPreview
  }
  deliveredFilePreview: {
    input: { artifactId: string; artifactVersionId: string }
    output: { base64: string; sha256: string; size: number; mimeType: string; name: string }
  }
  templateCatalogPage: { input: { offset: number }; output: { items: CatalogListItem[]; nextOffset: number | null } }
  expertCatalogPage: {
    input: { offset: number }
    output: { items: CatalogListItem[]; total: number; nextOffset: number | null }
  }
  cardImages: {
    input: { kind: 'experts'; id: string }
    output: { avatar?: string | null }
  }
  catalogAvatar: { input: string; output: string | null }
  listCatalog: { input: CatalogListItem['kind']; output: CatalogListItem[] }
  requestExpertAccess: { input: { id: string; reason: string }; output: ExpertItem }
  applicationSetup: { input: ApplicationInput; output: ApplicationSetup }
  applicationToolsetSetup: {
    input: import('./catalog-types').ApplicationToolsetInput
    output: import('./catalog-types').ApplicationToolsetSetup
  }
  saveApplicationToolset: {
    input: import('./catalog-types').SaveApplicationToolsetInput
    output: import('./catalog-types').ApplicationToolsetSelection
  }
  discoveryWorkspaces: { input: undefined; output: DiscoveryWorkspace[] }
  templateWorkspaces: { input: undefined; output: WorkspaceOption[] }
  templateOverview: { input: { id: string }; output: import('@xpert-ai/contracts').AssistantTemplateOverview }
  templateSetup: {
    input: { id: string; capabilities?: string[]; workspaceId?: string }
    output: {
      workspaces: WorkspaceOption[]
      hasPrimaryLanguageModel: boolean
      preflight?: import('./catalog-types').TemplatePreflight
    }
  }
  installTemplate: {
    input: {
      id: string
      workspaceId: string
      title: string
      prompt?: string
      capabilities?: string[]
      realtimeVoice?: import('./catalog-types').VoiceSelection
      modelId?: string
    }
    output: { botId: string }
  }
  createTemplateInstallation: {
    input: import('@xpert-ai/contracts').TemplateInstallationInput
    output: import('@xpert-ai/contracts').TemplateInstallation
  }
  getTemplateInstallation: { input: string; output: import('@xpert-ai/contracts').TemplateInstallation }
  retryTemplateInstallation: { input: string; output: import('@xpert-ai/contracts').TemplateInstallation }
  listTemplateInstallations: {
    input: { workspaceId: string; skip: number }
    output: { items: import('@xpert-ai/contracts').TemplateInstallation[]; total: number }
  }
  templateCatalogItem: { input: { id: string }; output: import('./catalog-types').TemplateItem }
  logout: { input: undefined; output: AppState }
}
declare global {
  interface Window {
    xpertDesktop?: {
      onDockNavigate?: (binding: string, callback: (target: AgentDockTarget) => void) => () => void
      onIslandReview?: (callback: (target: { botId: string; threadId: string }) => void) => () => void
      dockSettings: {
        onChange(callback: () => void): () => void
        displays(): Promise<{ id: string; label: string; internal: boolean }[]>
        choices(): Promise<DockChoices>
        select(scope: string, token: string, selected: boolean): Promise<DockChoices>
      }
      supportsWindowControl: boolean
      windowControl(method: 'status'): Promise<{ screen: boolean; accessibility: boolean }>
      windowControl(method: 'active'): Promise<{ title: string; name: string } | null>
      windowControl(method: 'stop' | 'permission' | 'managePermission' | 'run', value?: unknown): Promise<unknown>
      templateLinks?: {
        read: () => Promise<{ id: string; origin: string } | null>
        dismiss: (id: string) => Promise<boolean>
        onChange: (callback: () => void) => () => void
      }
      requestMicrophonePermission?: () => Promise<
        | { success: true }
        | {
            success: false
            code: 'audio_signing_missing' | 'audio_permission_denied' | 'audio_permission_check_failed' | 'forbidden'
          }
      >
      audioCapture?: (
        request: import('@xpert-ai/desktop-protocol').AudioCaptureRequest
      ) => Promise<import('@xpert-ai/desktop-protocol').AudioCaptureResult>
      updates?: import('./update-types').UpdateBridge
      onAvatarPointer?: (listener: (point: { x: number; y: number } | null) => void) => () => void
      onNewGroup?: (listener: () => void) => () => void
      onMenuAction?: (listener: (action: 'settings' | 'sign-out') => void) => () => void
      onWindowActivated?: (listener: () => void) => () => void
      onNotificationsChanged?: (listener: () => void) => () => void
      onAssistantActivityChanged?: (listener: () => void) => () => void
      invoke: <K extends keyof HostMethods>(
        method: K,
        argument?: HostMethods[K]['input']
      ) => Promise<HostResult<HostMethods[K]['output']>>
      openWorkspace: () => Promise<void>
      openPlatform: (payload: unknown) => Promise<boolean>
      setSidebarCollapsed: (collapsed: boolean) => void
      platform: string
    }
  }
}
import type {
  ApplicationInput,
  ApplicationSetup,
  CatalogListItem,
  WorkspaceConnectorItem,
  WorkspaceTarget,
  DiscoveryWorkspace,
  SkillCatalogItem,
  ExpertItem,
  WorkspaceOption
} from './catalog-types'
