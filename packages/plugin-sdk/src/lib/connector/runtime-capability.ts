import { createRuntimeCapability } from '../core'
import type { RuntimeIdentityScope } from '../runtime/runtime-scope'
import type { ConnectorRuntimeApi } from './strategy.interface'

export const ConnectorRuntimeCapability = createRuntimeCapability<ConnectorRuntimeApi>('platform.connector', {
  description: 'Resolve connector credentials for agent middleware.'
})

/** No binding or provider grants means no connector access. */
export type ConnectorRuntimeScope = RuntimeIdentityScope & {
  /** Server-owned View host identity, set only after the host authorizes the Assistant and its graph. */
  viewHost?: { type: 'agent'; id: string }
  /** Host-validated Agent Plugin dependencies may use their workspace binding in an authorized project. */
  allowWorkspaceBindingsInProject?: boolean
  /** Host-selected bindings, including IDs pinned by enabled graph Connector nodes. */
  connectorBindingIds?: string[] | null
  /** Providers configured by enabled graph Connector nodes without a pinned ID. */
  connectorProviders?: string[] | null
}

export type SelectedRuntimeConnectorBinding = { bindingId: string; provider: string }
