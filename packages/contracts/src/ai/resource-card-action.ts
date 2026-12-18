import { isResourceCardActionId } from '@xpert-ai/chatkit-types'

export * from './resource-card-action.schema'
export {
  isResourceCardActionId,
  parseResourceCardActionDeclaration,
  parseResourceCardActions
} from '@xpert-ai/chatkit-types'
export type {
  ResourceCardActionConfirmation,
  ResourceCardActionDeclaration,
  ResourceCardActionOutcome,
  ResourceCardActionRequest,
  ResourceCardActionResult,
  ResourceCardActionScope
} from '@xpert-ai/chatkit-types'

/** Standard operations with a well-defined host responsibility. */
export type ResourceCardActionOperation =
  /** Observe the current projection without mutating the resource. */
  | 'refresh'
  /** Obtain the authorized reference without publishing a message. */
  | 'quote'
  /** Prepare an independently verifiable review request. */
  | 'review'
  /** Approve the exact prepared request under a current human grant. */
  | 'confirm'

/** Plugin operations are owner-qualified. Unqualified operations belong to the platform. */
export function resourceCardActionId(pluginName: string | undefined, operation: ResourceCardActionOperation): string {
  const id = (pluginName === undefined ? '' : pluginName + ':') + 'resource-card.' + operation
  if (!isResourceCardActionId(id)) throw new Error('Invalid resource card action identifier')
  return id
}
