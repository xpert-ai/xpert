import { createRuntimeCapability } from '../core/runtime-capability'
import type { ConnectorActionDescriptor } from './actions'

export interface ConnectorActionTarget {
  provider: string
  bindingId?: string | null
  /** Equality constraint on the authorized binding, never a binding selector. */
  expectedConnectorId?: string
  /** Opaque configuration revision required for the authorized binding. */
  expectedConnectorVersion?: string
}

export interface ConnectorActionRequest extends ConnectorActionTarget {
  action: string
  input?: Record<string, unknown>
  signal?: AbortSignal
}

export interface ConnectorActionIdentity {
  bindingId: string
  /** Stable identity of the selected connector. */
  connectorId: string
  /** Opaque revision of the connector configuration, excluding plaintext credentials. */
  connectorVersion: string
  provider: string
}

export interface ConnectorActionResult<T = unknown> extends ConnectorActionIdentity {
  action: string
  output: T
}

export interface ConnectorAssistantContext {
  tenantId: string
  organizationId?: string | null
  projectId?: string | null
  workspaceId?: string | null
  xpertId: string
  source: string
  initiatedByUserId?: string | null
}

export interface ConnectorActionsScopedApi {
  listActions(
    target: ConnectorActionTarget
  ): Promise<ConnectorActionIdentity & { actions: ConnectorActionDescriptor[] }>
  invoke<T = unknown>(request: ConnectorActionRequest): Promise<ConnectorActionResult<T>>
}

export interface ConnectorActionsApi extends ConnectorActionsScopedApi {
  /** Restricted to trusted callers. Interactive scopes cannot switch Assistants. */
  forAssistant(principal: ConnectorAssistantContext): ConnectorActionsScopedApi
}

export const ConnectorActionsRuntimeCapability = createRuntimeCapability<ConnectorActionsApi>(
  'platform.connector.actions',
  {
    description:
      'List and invoke actions on shared connectors authorized for the current Assistant without exposing credentials.'
  }
)
