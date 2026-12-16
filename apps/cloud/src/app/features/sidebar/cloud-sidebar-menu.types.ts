import type { AiFeatureEnum, FeatureEnum } from '../../@core/types'

type CloudMenuFeatureKey = AiFeatureEnum | FeatureEnum

export interface CloudMenuData {
  translationKey?: string
  permissionKeys?: string[]
  featureKey?: CloudMenuFeatureKey | CloudMenuFeatureKey[]
  activePathPrefixes?: string[]
  inactivePathPrefixes?: string[]
  hideWhenAllChildrenHidden?: boolean
  hide?: () => boolean
  organizationShortcut?: boolean
  urlPrefix?: string
  urlPostfix?: string
  subtitleKey?: string
  subtitleDefault?: string
  badge?: string | number
  onboardingTarget?: string
  workspaceSection?: 'skills' | 'connectors' | 'files' | 'knowledges' | 'settings'
  action?: 'newBosiConversation' | 'openAssistantSettings' | 'openBosiLibrary'
  sidebarSection?: 'explore' | 'projects' | 'workspaces'
  panel?: 'explore' | 'evolution' | 'plugins' | 'mcp' | 'models' | 'approvals' | 'settings'
  [key: string]: unknown
}

export interface CloudMenuItem {
  title: string
  icon?: string
  link?: string
  external?: boolean
  pathMatch?: string
  home?: boolean
  admin?: boolean
  data: CloudMenuData
  children?: CloudMenuItem[]
  hidden?: boolean
  expanded?: boolean
  isActive?: boolean
}
