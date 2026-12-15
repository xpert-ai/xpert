import { applyDecorators, Injectable, SetMetadata } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import type {
  AssistantCapabilityToolsetRequirement,
  AssistantCapabilityClient,
  AssistantCapabilityClientRequirement,
  AssistantCapabilityGuide,
  I18nObject,
  IconDefinition,
  LanguagesEnum,
  ModelFeature,
  TXpertTeamDraft,
  TXpertTemplate
} from '@xpert-ai/contracts'
import { BaseStrategyRegistry } from '../strategy'
import { STRATEGY_META_KEY } from '../types'
export { applyAssistantMiddleware, hasAssistantMiddleware } from './middleware'

export interface AssistantCapabilityContext {
  template: TXpertTemplate
  draft: TXpertTeamDraft
  language: LanguagesEnum
  /** Provided again at installation; providers must not silently select a fallback. */
  sandboxProviders?: { type: string }[]
}

export interface AssistantCapabilityApplyContext extends AssistantCapabilityContext {
  loadTemplate: (id: string) => Promise<TXpertTemplate>
}

/** Optional capabilities default to off. IDs are stable machine-readable keys. */
export interface IAssistantCapabilityProvider {
  readonly key: string
  readonly label: string | I18nObject
  readonly description: string | I18nObject
  /** Public visual identity of this capability, independent of availability and authorization. */
  readonly icon?: IconDefinition
  /** Localizable, public capability guidance, independent of runtime policy and draft state. */
  readonly guide?: AssistantCapabilityGuide<string | I18nObject>
  readonly requiredModelFeatures?: ModelFeature[]
  /** Existing workspace connections resolved by the host, outside the pure apply hook. */
  readonly toolsets?: readonly AssistantCapabilityToolsetRequirement[]
  /** Explicitly opt into the blank Assistant creation flow. */
  readonly availableForBlankAssistant?: boolean
  /** Opt into a simple creation switch; no additional capability-specific configuration is needed. */
  readonly supportsQuickCreation?: boolean
  /** Omitted means both clients are supported; native authorization remains a runtime concern. */
  readonly supportedClients?: readonly AssistantCapabilityClient[]
  readonly clientRequirements?: readonly AssistantCapabilityClientRequirement[]
  /** Distribution extensions to specific templates, without changing their portable source. */
  readonly templates?: { templateId: string; required: boolean }[]
  /** Detect a capability already owned by the base workflow; it cannot be removed by a new overlay. */
  isEnabled?(draft: TXpertTeamDraft): boolean
  check(context: AssistantCapabilityContext): Promise<{ available: boolean; reason?: string }>
  /** Deterministic draft composition; never creates external resources. */
  apply(context: AssistantCapabilityApplyContext): Promise<void>
}

export const ASSISTANT_CAPABILITY_PROVIDER = 'ASSISTANT_CAPABILITY_PROVIDER'
export const AssistantCapabilityProvider = (key: string) =>
  applyDecorators(
    SetMetadata(ASSISTANT_CAPABILITY_PROVIDER, key),
    SetMetadata(STRATEGY_META_KEY, ASSISTANT_CAPABILITY_PROVIDER)
  )

@Injectable()
export class AssistantCapabilityProviderRegistry extends BaseStrategyRegistry<IAssistantCapabilityProvider> {
  constructor(discovery: DiscoveryService, reflector: Reflector) {
    super(ASSISTANT_CAPABILITY_PROVIDER, discovery, reflector)
  }
}
