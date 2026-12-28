import type { WorkbenchViewLocation } from '@xpert-ai/contracts'
import type { ProfileViewRequest } from '../assistant-profile-types'
import type { WorkbenchNavigation } from '../workbench-entry'
export type ProjectViewQuery = Pick<WorkbenchViewLocation, 'selectionId' | 'parameters'>
export type ContentCommandResult =
  | { kind: 'navigate'; location: WorkbenchViewLocation }
  | { kind: 'resolved'; navigation: WorkbenchViewLocation & { target: 'workbench.view' } }
  | { kind: 'link' | 'copyLink' | 'external'; url: string }
  | { kind: 'copy'; text: string }
export type ProjectViewNavigation =
  | ({ target: 'view' } & WorkbenchViewLocation)
  /** A project View resolved a concrete Assistant workbench destination. */
  | { target: 'workbench'; navigation: WorkbenchNavigation }
  | { target: 'conversation'; conversationId: string; executionId?: string }
  | { target: 'external'; url: string }
export type ProjectViewRequest = Omit<ProfileViewRequest, 'operation' | 'commandKey' | 'payload'> & {
  operation: 'data' | 'options' | 'action' | 'file' | 'access'
  file?: { name: string; type: string; data: string }
}
