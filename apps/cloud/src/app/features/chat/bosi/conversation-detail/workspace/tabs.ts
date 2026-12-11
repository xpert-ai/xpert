import type { FileChangeReviewTab } from '../../file-change-review.types'
import type { BosiFixedViewTab } from '../../bosi-fixed-view-stack.component'
import type { WorkbenchArtifactTab } from '../../workbench-artifact-tabs'
import type { BosiBrowserTab } from './browser'

export type BosiStaticTabId = 'files' | 'terminal' | 'tasks'

export type BosiAddableWorkspaceTabKind = BosiStaticTabId | 'browser'

export type BosiWorkspaceTabKind = BosiAddableWorkspaceTabKind | 'fixed-view' | 'artifact' | 'file-review'

export type BosiToolTab = {
  id: string
  kind: BosiStaticTabId
}

export type BosiWorkspaceTab =
  | BosiToolTab
  | BosiBrowserTab
  | BosiFixedViewTab
  | WorkbenchArtifactTab
  | FileChangeReviewTab

export type BosiConversationPanel = BosiStaticTabId | 'preview' | 'fixed-view' | 'artifact' | 'file-review'

export const TASKS_WORKSPACE_TAB_ID = 'tasks'
