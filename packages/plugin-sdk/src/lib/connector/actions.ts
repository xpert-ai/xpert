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

/** Optional programmatic action surface exposed by a connector strategy. */
export interface ConnectorActionProvider {
  list(): ConnectorActionDescriptor[]
  invoke(action: string, input: Record<string, unknown>, context: ConnectorActionExecutionContext): Promise<unknown>
}
