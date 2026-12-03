import { Injectable } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { BaseStrategyRegistry, resolveStrategyMetadataTarget, StrategySource } from '../../strategy'
import { AGENT_MIDDLEWARE_DEFINITION, AGENT_MIDDLEWARE_STRATEGY } from './strategy.decorator'
import { IAgentMiddlewareStrategy } from './strategy.interface'
import type { AgentMiddlewareDefinition, AgentMiddlewareRegistrationOptions } from './definition'

@Injectable()
export class AgentMiddlewareRegistry extends BaseStrategyRegistry<IAgentMiddlewareStrategy> {
  private readonly definitions = new WeakMap<IAgentMiddlewareStrategy, Map<string, AgentMiddlewareDefinition>>()

  constructor(discoveryService: DiscoveryService, reflector: Reflector) {
    super(AGENT_MIDDLEWARE_STRATEGY, discoveryService, reflector)
  }

  /** Registers a generated adapter and its metadata atomically, without changing its runtime interface. */
  override register(
    provider: string,
    strategy: IAgentMiddlewareStrategy,
    source: StrategySource,
    options?: AgentMiddlewareRegistrationOptions
  ) {
    const definition = options ? Object.freeze({ provider, template: options.template }) : undefined
    const previous = super.register(provider, strategy, source)
    const definitions = this.definitions.get(strategy) ?? new Map<string, AgentMiddlewareDefinition>()
    if (definition) definitions.set(provider, definition)
    else definitions.delete(provider)
    this.definitions.set(strategy, definitions)
    return previous
  }

  /** Resolves metadata for the same scoped registration used at runtime; never falls back independently. */
  findDefinition(provider: string, organizationId?: string): AgentMiddlewareDefinition | undefined {
    const strategy = this.findByName(provider, organizationId)
    if (!strategy) return undefined
    const explicit = this.definitions.get(strategy)?.get(provider)
    if (explicit) return explicit
    const target = resolveStrategyMetadataTarget(strategy)
    const definition = target
      ? this.reflector.get<AgentMiddlewareDefinition>(AGENT_MIDDLEWARE_DEFINITION, target)
      : undefined
    return definition?.provider === provider ? definition : { provider }
  }
}
