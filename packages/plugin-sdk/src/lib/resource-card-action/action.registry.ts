import { Injectable } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { isResourceCardActionId } from '@xpert-ai/contracts'
import { NamedProviderRegistry } from '../core/named-provider.registry'
import type { ResourceCardType } from '../resource-card-provider/types'
import type { StrategySource } from '../strategy'
import { RESOURCE_CARD_ACTION_PROVIDER } from './action.decorator'
import type { IResourceCardActionHandler, IResourceCardActionProvider } from './types'

function validResource(value: unknown): value is ResourceCardType {
  return (
    !!value &&
    typeof value === 'object' &&
    'namespace' in value &&
    typeof value.namespace === 'string' &&
    !!value.namespace &&
    value.namespace.trim() === value.namespace &&
    'type' in value &&
    typeof value.type === 'string' &&
    !!value.type &&
    value.type.trim() === value.type
  )
}

function validHandler(value: unknown): value is IResourceCardActionHandler {
  return (
    !!value &&
    typeof value === 'object' &&
    'id' in value &&
    isResourceCardActionId(value.id) &&
    'execute' in value &&
    typeof value.execute === 'function' &&
    (!('inputSchema' in value) ||
      value.inputSchema === undefined ||
      (!!value.inputSchema &&
        typeof value.inputSchema === 'object' &&
        !Array.isArray(value.inputSchema) &&
        'type' in value.inputSchema &&
        value.inputSchema.type === 'object'))
  )
}

function validActionName(name: string) {
  return /^[a-zA-Z0-9_-]+$/.test(name) && !['__proto__', 'prototype', 'constructor'].includes(name)
}

@Injectable()
export class ResourceCardActionProviderRegistry extends NamedProviderRegistry<IResourceCardActionProvider> {
  constructor(discovery: DiscoveryService, reflector: Reflector) {
    super(RESOURCE_CARD_ACTION_PROVIDER, discovery, reflector)
  }

  protected isProvider(instance: object): instance is IResourceCardActionProvider {
    if (
      !('resources' in instance) ||
      !Array.isArray(instance.resources) ||
      !instance.resources.length ||
      !instance.resources.every(validResource) ||
      !('actions' in instance) ||
      !instance.actions ||
      typeof instance.actions !== 'object' ||
      Array.isArray(instance.actions)
    )
      return false
    const keys = instance.resources.map((resource: ResourceCardType) =>
      JSON.stringify([resource.namespace, resource.type])
    )
    const entries = Object.entries(instance.actions)
    return (
      keys.length === new Set(keys).size &&
      entries.length > 0 &&
      entries.every(([name, handler]) => validActionName(name) && validHandler(handler))
    )
  }

  override assertCanRegister(name: string, provider: IResourceCardActionProvider, source: StrategySource) {
    if (!this.isProvider(provider)) throw new Error('Invalid resource card action provider')
    super.assertCanRegister(name, provider, source)
    for (const [key, handler] of Object.entries(provider.actions)) {
      if (handler.id !== name + '.' + key) throw new Error('Resource card action does not belong to its provider')
    }
  }

  /** The host supplies the original resource type and its trusted owner, independent of the requested action. */
  resolve(
    actionId: string,
    resource: ResourceCardType,
    pluginName: string | undefined,
    organizationId?: string
  ): IResourceCardActionHandler | undefined {
    if (!isResourceCardActionId(actionId)) return undefined
    const separator = actionId.lastIndexOf('.')
    const key = actionId.slice(separator + 1)
    if (!validActionName(key)) return undefined
    const provider = this.findByName(actionId.slice(0, separator), organizationId)
    if (!provider || !Object.prototype.hasOwnProperty.call(provider.actions, key)) return undefined
    const source = this.getSource(provider)
    if ((source.kind === 'plugin' ? source.pluginName : undefined) !== pluginName) return undefined
    if (!provider.resources.some(({ namespace, type }) => namespace === resource.namespace && type === resource.type))
      return undefined
    const handler = provider.actions[key]
    return handler.id === actionId ? handler : undefined
  }
}
