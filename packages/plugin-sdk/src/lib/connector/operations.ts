import type { ConnectorProviderScope, RuntimeI18nText } from './strategy.interface'

/** Side-effect classification declared by a governed connector operation. */
export type ConnectorOperationEffect =
  /** Reads external state without mutating remote data or sending messages. */
  | 'read'
  /** Mutates state within the connected external system. */
  | 'write'
  /** Dispatches messages or side effects to external recipients outside the system. */
  | 'external_send'

/** Metadata describing one governed programmatic operation exposed by a connector strategy. */
export interface ConnectorOperationDescriptor {
  name: string
  effect: ConnectorOperationEffect
  description?: RuntimeI18nText
}

/** Host-supplied execution context passed to a connector operation implementation. */
export interface ConnectorOperationExecutionContext {
  scope: ConnectorProviderScope
  bindingId: string
  provider: string
  authMethodId: string
  credentials: Record<string, unknown>
  signal?: AbortSignal
}

/** Optional programmatic operation surface exposed by a connector strategy. */
export interface ConnectorOperationProvider {
  list(): ConnectorOperationDescriptor[]
  invoke(
    operation: string,
    input: Record<string, unknown>,
    context: ConnectorOperationExecutionContext
  ): Promise<unknown>
}
