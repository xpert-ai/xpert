import { applyDecorators, SetMetadata } from '@nestjs/common'
import { STRATEGY_META_KEY } from '../../types'
import type { AgentMiddlewareDefinition, AgentMiddlewareRegistrationOptions } from './definition'

export const AGENT_MIDDLEWARE_STRATEGY = 'AGENT_MIDDLEWARE_STRATEGY'
export const AGENT_MIDDLEWARE_DEFINITION = 'AGENT_MIDDLEWARE_DEFINITION'

export const AgentMiddlewareStrategy = (provider: string, options: AgentMiddlewareRegistrationOptions = {}) => {
  const definition: AgentMiddlewareDefinition = Object.freeze({ provider, template: options.template })
  return applyDecorators(
    SetMetadata(AGENT_MIDDLEWARE_STRATEGY, provider),
    SetMetadata(AGENT_MIDDLEWARE_DEFINITION, definition),
    SetMetadata(STRATEGY_META_KEY, AGENT_MIDDLEWARE_STRATEGY)
  )
}
