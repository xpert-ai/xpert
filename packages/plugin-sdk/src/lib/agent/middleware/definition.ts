import type { AgentMiddlewareTemplatePolicy } from './template'

/** Provider registration metadata, separate from the strategy that creates runtime middleware. */
export interface AgentMiddlewareDefinition {
  readonly provider: string
  /** Custom migration rules. When omitted, the host accepts only empty options. */
  readonly template?: AgentMiddlewareTemplatePolicy
}

export type AgentMiddlewareRegistrationOptions = Omit<AgentMiddlewareDefinition, 'provider'>
