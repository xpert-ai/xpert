import type { AssistantWorkbenchTarget, WorkbenchExtensionViewOpenRequest } from '@xpert-ai/contracts'
import type { Bot } from './types'

export interface ProjectNavigation {
  target: 'project.pipelines'
  projectId: string
  organizationId?: string | null
  pipelineInstanceId?: string
  pipelineRoundId?: string
  pipelineNodeId?: string
}
export type WorkbenchNavigation = ProjectNavigation | AssistantWorkbenchTarget
/** Internal host options. These values are never sent through the IPC target parser. */
export type WorkbenchOpenOptions = { layout?: 'maximized' }
export type DesktopWorkbenchTarget = WorkbenchExtensionViewOpenRequest & {
  assistantId: string
  projectId: string | null
  organizationId: string | null
  source?: WorkbenchNavigation
  /** Let ChatKit restore the saved split or maximized layout for this Assistant. */
  restoreLayout?: boolean
  requestId?: string
}
export type ResolvedWorkbenchTarget = DesktopWorkbenchTarget & { source: WorkbenchNavigation; bot: Bot }
export type WorkbenchRuntimeScope = { assistantId: string; projectId: string | null; organizationId: string | null }

export function sharingTarget(
  assistantId: string,
  organizationId: string | null | undefined,
  current?: WorkbenchRuntimeScope | null
): AssistantWorkbenchTarget {
  return {
    target: 'workbench.view',
    assistantId,
    organizationId: organizationId ?? null,
    projectId:
      current?.assistantId === assistantId && current.organizationId === organizationId ? current.projectId : null,
    viewKey: 'platform.assistant-settings__settings',
    selectionId: 'sharing',
    // A repeated shortcut is a new section selection, not a request to reload the view.
    parameters: { section: 'sharing', sectionRequest: Date.now() }
  }
}
