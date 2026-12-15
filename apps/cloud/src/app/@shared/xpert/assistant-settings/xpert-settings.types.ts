import type { Signal } from '@angular/core'
import type { IAssistantBinding, TXpertTeamDraft, XpertWorkspaceDataScope } from '@xpert-ai/contracts'

export type XpertDraftSettingsSection =
  | 'general'
  | 'models'
  | 'conversation'
  | 'workbench'
  | 'files'
  | 'speech'
  | 'memory'
  | 'runtime'

export type XpertSettingsSection =
  | XpertDraftSettingsSection
  | 'personalization'
  | 'assistant'
  | 'statistics'
  | 'externalExperts'
  | 'subagents'
  | 'skills'
  | 'middleware'
  | 'capabilities'

export const XPERT_DRAFT_SETTINGS_SECTIONS: ReadonlyArray<{
  key: XpertDraftSettingsSection
  group: 'Basic' | 'Experience' | 'Execution'
  icon: string
}> = [
  { key: 'general', group: 'Basic', icon: 'huge-settings' },
  { key: 'models', group: 'Basic', icon: 'huge-box' },
  { key: 'conversation', group: 'Experience', icon: 'huge-message' },
  { key: 'workbench', group: 'Experience', icon: 'huge-palette' },
  { key: 'files', group: 'Experience', icon: 'huge-attachment' },
  { key: 'speech', group: 'Experience', icon: 'huge-mic' },
  { key: 'memory', group: 'Execution', icon: 'huge-database' },
  { key: 'runtime', group: 'Execution', icon: 'huge-play' }
]

export const XPERT_SETTINGS_SECTIONS = [
  ...XPERT_DRAFT_SETTINGS_SECTIONS.filter(({ key }) => key !== 'runtime'),
  { key: 'capabilities', group: 'Execution', icon: 'huge-energy' },
  { key: 'externalExperts', group: 'Execution', icon: 'huge-users' },
  { key: 'subagents', group: 'Execution', icon: 'huge-network' },
  { key: 'skills', group: 'Execution', icon: 'huge-idea' },
  { key: 'middleware', group: 'Execution', icon: 'huge-puzzle' },
  { key: 'personalization', group: 'Experience', icon: 'huge-sparkles' },
  { key: 'assistant', group: 'Execution', icon: 'huge-bot' },
  { key: 'statistics', group: 'Execution', icon: 'huge-chart' }
] as const

/** The dialog edits the active draft; it must never create a second Studio store. */
export interface XpertSettingsSource {
  id: string
  draft: Signal<TXpertTeamDraft>
  workspaceDataScope: XpertWorkspaceDataScope
  saving: Signal<boolean>
  unsaved: Signal<boolean>
  error: Signal<string | null>
  update: (change: (draft: TXpertTeamDraft) => TXpertTeamDraft) => void
  save: () => Promise<void>
  reload?: () => Promise<void>
  discard?: () => void
}

export interface XpertSettingsDialogData {
  source: XpertSettingsSource
  saveMode?: XpertSettingsSaveMode
  binding?: IAssistantBinding | null
  organizationId?: string | null
  section: XpertSettingsSection
  selectSection: (section: XpertSettingsSection) => void
  publish?: () => Promise<void>
}

export type XpertSettingsSaveMode = 'draft' | 'publish'
