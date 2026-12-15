import type { JSONValue } from '@xpert-ai/contracts'
import type { ConnectorProviderScope, RuntimeI18nText } from './strategy.interface'

/** Public metadata for a connector action available to the calling plugin. */
export interface ConnectorActionDescriptor {
  name: string
  description?: RuntimeI18nText
  inputSchema?: Record<string, JSONValue>
}

/** Host-supplied execution context passed to a connector action implementation. */
export interface ConnectorActionExecutionContext {
  scope: ConnectorProviderScope
  bindingId: string
  provider: string
  authMethodId: string
  credentials: Record<string, unknown>
  signal?: AbortSignal
}

/** Provider-independent classification of a connector action failure. */
export type ConnectorActionErrorReason =
  /** The action input or a referenced resource is invalid. */
  | 'invalid_input'
  /** Connector settings are missing or incompatible. */
  | 'configuration'
  /** The provider could not authenticate the account. */
  | 'authentication'
  /** The provider explicitly refused the action. */
  | 'rejected'
  /** The response did not arrive within the allotted time. */
  | 'timeout'
  /** A required service was unreachable or unavailable. */
  | 'unavailable'
  /** The failure has no more specific classification. */
  | 'operation_failed'

/** Certainty about the external effect, independent of the failure reason. */
export type ConnectorActionErrorOutcome =
  /** The provider confirmed that the action took effect. */
  | 'applied'
  /** The effect cannot be determined. Repetition risks duplicate effects. */
  | 'unknown'
  /** The provider confirmed that the action had no effect. */
  | 'not_applied'

/** Public recovery metadata declared by a connector on an error or its response. */
export interface ConnectorActionErrorFields {
  /** Stable public constant paired with a reason. Never include credentials or request data. */
  code?: string
  reason?: ConnectorActionErrorReason
  outcomeCertainty?: ConnectorActionErrorOutcome
  /** A retry may be considered only when the action was not applied. */
  retryable?: boolean
}

/** Optional programmatic action surface exposed by a connector strategy. */
export interface ConnectorActionProvider {
  list(): ConnectorActionDescriptor[]
  invoke(action: string, input: Record<string, unknown>, context: ConnectorActionExecutionContext): Promise<unknown>
}
