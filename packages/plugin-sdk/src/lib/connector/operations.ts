import type { JSONValue } from '@xpert-ai/contracts'
import type { ConnectorProviderScope, RuntimeI18nText } from './strategy.interface'

/** Public metadata for a connector operation available to the calling plugin. */
export interface ConnectorOperationDescriptor {
  name: string
  description?: RuntimeI18nText
  inputSchema?: Record<string, JSONValue>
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
