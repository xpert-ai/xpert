import { createRuntimeCapability } from '../core/runtime-capability'
import type { ConnectorOperationDescriptor, ConnectorOperationEffect } from './operations'

export interface ConnectorInvocationTarget {
  provider: string
  bindingId?: string | null
  /** Equality constraint on the authorized binding, never a binding selector. */
  expectedConnectorId?: string
  /** Opaque configuration revision required for the authorized binding. */
  expectedConnectorVersion?: string
}

export interface ConnectorInvocationListOptions {
  allowedEffects?: readonly ConnectorOperationEffect[]
}

export interface ConnectorInvocationRequest extends ConnectorInvocationTarget {
  operation: string
  input?: Record<string, unknown>
  allowedEffects?: readonly ConnectorOperationEffect[]
  signal?: AbortSignal
}

interface ConnectorInvocationIdentity {
  bindingId: string
  /** Stable identity of the selected connector. */
  connectorId: string
  /** Opaque revision of the connector configuration, excluding plaintext credentials. */
  connectorVersion: string
  provider: string
}

export interface ConnectorInvocationResult<T = unknown> extends ConnectorInvocationIdentity {
  operation: string
  effect: ConnectorOperationEffect
  output: T
}

export interface ConnectorBackgroundAssistantContext {
  tenantId: string
  organizationId?: string | null
  projectId?: string | null
  workspaceId?: string | null
  xpertId: string
  jobSource: string
  initiatedByUserId?: string | null
  allowedEffects?: readonly ConnectorOperationEffect[]
}

export interface ConnectorInvocationScopedApi {
  listOperations(
    target: ConnectorInvocationTarget,
    options?: ConnectorInvocationListOptions
  ): Promise<ConnectorInvocationIdentity & { operations: ConnectorOperationDescriptor[] }>
  invoke<T = unknown>(request: ConnectorInvocationRequest): Promise<ConnectorInvocationResult<T>>
}

export interface ConnectorInvocationRuntimeApi extends ConnectorInvocationScopedApi {
  forBackgroundAssistant(principal: ConnectorBackgroundAssistantContext): ConnectorInvocationScopedApi
}

export const ConnectorInvocationRuntimeCapability = createRuntimeCapability<ConnectorInvocationRuntimeApi>(
  'platform.connector.invocation',
  {
    description:
      'Invoke governed programmatic operations on active shared Connectors granted to the current Assistant without exposing credentials to the caller.'
  }
)
