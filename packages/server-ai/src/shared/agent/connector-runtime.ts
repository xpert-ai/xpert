import { ForbiddenException } from '@nestjs/common'
import { IWFNMiddleware, normalizeMiddlewareProvider, TXpertTeamNode, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import type {
    AgentMiddlewareRuntimeScope,
    ConnectorOperationEffect,
    SelectedRuntimeConnectorBinding
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { CONNECTOR_MIDDLEWARE_NAME, connectorOperationEffects } from '../../xpert-middleware/connector-template-policy'

export function getConnectorMiddlewareScope(
    nodes: TXpertTeamNode[],
    selectedBindings: SelectedRuntimeConnectorBinding[]
) {
    const connectorBindingIds = new Set<string>()
    const pinnedProviders = new Map<string, string>()
    const connectorProviders = new Set<string>()
    const graphProviders = new Set<string>()
    const pinnedBindings = new Map(selectedBindings.map(({ provider, bindingId }) => [provider, bindingId]))

    const connectorEffectGrants: Record<string, ConnectorOperationEffect[]> = {}
    for (const node of nodes) {
        if (node.type !== 'workflow' || node.entity.type !== WorkflowNodeTypeEnum.MIDDLEWARE) {
            continue
        }
        const entity = node.entity as IWFNMiddleware
        if (normalizeMiddlewareProvider(entity.provider) !== CONNECTOR_MIDDLEWARE_NAME) {
            continue
        }
        const provider = typeof entity.options?.provider === 'string' ? entity.options.provider.trim() : ''
        const connectorId = typeof entity.options?.connectorId === 'string' ? entity.options.connectorId.trim() : ''
        if (!provider) continue

        const key = connectorId ? `binding:${connectorId}` : `provider:${provider}`
        const allowed = entity.options?.allowedEffects
        const previous = connectorEffectGrants[key] ?? []
        connectorEffectGrants[key] = connectorOperationEffects.filter(
            (effect) =>
                previous.includes(effect) ||
                allowed === undefined ||
                (Array.isArray(allowed) && allowed.includes(effect))
        )
        graphProviders.add(provider)
        if (connectorId) {
            const existing = pinnedBindings.get(provider)
            const declared = pinnedProviders.get(connectorId)
            if ((existing && existing !== connectorId) || (declared && declared !== provider)) {
                throw new ForbiddenException(
                    t('server-ai:Error.ConnectorAccessDenied', {
                        defaultValue: 'Connector access is not available in the current scope'
                    })
                )
            }
            pinnedBindings.set(provider, connectorId)
            pinnedProviders.set(connectorId, provider)
            connectorBindingIds.add(connectorId)
        } else {
            connectorProviders.add(provider)
        }
    }

    return {
        connectorBindingIds: [...connectorBindingIds],
        connectorProviders: [...connectorProviders],
        connectorEffectGrants,
        pinnedProviders,
        // One provider has one binding per scope. Its existing graph node owns
        // tool preferences and ordering; only graphless selections need a builtin.
        additionalBindings: selectedBindings.filter(({ provider }) => !graphProviders.has(provider))
    }
}

export type ConnectorGraphGrants = Omit<ReturnType<typeof getConnectorMiddlewareScope>, 'additionalBindings'>

/** An issued runtime cannot acquire new keys or effects from a later publication. */
export function intersectConnectorGrants(
    current: ConnectorGraphGrants,
    issued: Pick<AgentMiddlewareRuntimeScope, 'connectorBindingIds' | 'connectorProviders' | 'connectorEffectGrants'>
): ConnectorGraphGrants {
    const connectorEffectGrants: ConnectorGraphGrants['connectorEffectGrants'] = {}
    function intersect(key: string) {
        const ceiling = issued.connectorEffectGrants?.[key]
        const active = current.connectorEffectGrants[key]
        if (!ceiling || !active) return false
        connectorEffectGrants[key] = active.filter((effect) => ceiling.includes(effect))
        return true
    }
    const connectorBindingIds = current.connectorBindingIds.filter(
        (id) => issued.connectorBindingIds?.includes(id) && intersect(`binding:${id}`)
    )
    const connectorProviders = current.connectorProviders.filter(
        (name) => issued.connectorProviders?.includes(name) && intersect(`provider:${name}`)
    )
    return { connectorBindingIds, connectorProviders, connectorEffectGrants, pinnedProviders: current.pinnedProviders }
}
