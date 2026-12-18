import type { ConversationResourceCard, ResourceCardActionRequest, ResourceCardActionResult } from '@xpert-ai/contracts'
import type { ResourceCardType } from '../resource-card-provider/types'
import type { OrganizationRuntimeActor } from '../runtime/actor'

export interface ResourceCardActionContext {
  /** Authenticated actor in the authorized organization, independent of the card author. */
  readonly principal: Readonly<OrganizationRuntimeActor>
  /** Current host-authorized projection. Domain permissions must still hold when executing. */
  readonly card: ConversationResourceCard
  /** Correlation identifiers convey no authority. The domain must validate all input. */
  readonly request: ResourceCardActionRequest
  /** Cancellation cannot attest whether a side effect has occurred. */
  readonly signal: AbortSignal
}

export interface IResourceCardActionHandler {
  /** Exact identity within the owning provider's namespace. */
  readonly id: string
  /** Domain-owned JSON Schema. Presentation metadata cannot relax it. */
  readonly inputSchema?: Record<string, unknown>
  /** Changes require current domain authorization, matching state and idempotent execution. */
  execute(context: ResourceCardActionContext): Promise<ResourceCardActionResult>
}

/** Resource ownership and action ownership must agree within the active installation scope. */
export interface IResourceCardActionProvider {
  readonly resources: readonly ResourceCardType[]
  /** Only explicitly declared local names are eligible for dispatch. */
  readonly actions: Readonly<Record<string, IResourceCardActionHandler>>
}
