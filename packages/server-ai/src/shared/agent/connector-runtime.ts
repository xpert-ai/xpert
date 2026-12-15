import { ForbiddenException } from '@nestjs/common'
import { IWFNMiddleware, normalizeMiddlewareProvider, TXpertTeamNode, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import type { SelectedRuntimeConnectorBinding } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { CONNECTOR_MIDDLEWARE_NAME } from '../../xpert-middleware/connector-template-policy'

export function getConnectorMiddlewareScope(
    nodes: TXpertTeamNode[],
    selectedBindings: SelectedRuntimeConnectorBinding[]
) {
    const connectorBindingIds = new Set<string>()
    const pinnedProviders = new Map<string, string>()
    const connectorProviders = new Set<string>()
    const graphProviders = new Set<string>()
    const pinnedBindings = new Map(selectedBindings.map(({ provider, bindingId }) => [provider, bindingId]))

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
        pinnedProviders,
        // One provider has one binding per scope. Its existing graph node owns
        // tool preferences and ordering; only graphless selections need a builtin.
        additionalBindings: selectedBindings.filter(({ provider }) => !graphProviders.has(provider))
    }
}

export type ConnectorGraphGrants = Omit<ReturnType<typeof getConnectorMiddlewareScope>, 'additionalBindings'>

function getVisibleConnectorScope(
    enabledNodes: TXpertTeamNode[],
    visibleMiddlewareNodes: TXpertTeamNode[],
    selectedBindings: SelectedRuntimeConnectorBinding[]
) {
    // Template selection controls visibility, but only the original nodes define action grants.
    const visibleKeys = new Set(visibleMiddlewareNodes.map(({ key }) => key))
    const visibleOriginalNodes = enabledNodes.filter(({ key }) => visibleKeys.has(key))
    return getConnectorMiddlewareScope(visibleOriginalNodes, selectedBindings)
}

export function getChatConnectorMiddlewareScope(
    enabledNodes: TXpertTeamNode[],
    visibleMiddlewareNodes: TXpertTeamNode[],
    selectedBindings: SelectedRuntimeConnectorBinding[]
) {
    const { connectorBindingIds, connectorProviders, additionalBindings } = getVisibleConnectorScope(
        enabledNodes,
        visibleMiddlewareNodes,
        selectedBindings
    )

    // Chat tools also need the exact bindings selected for this turn.
    const chatBindingIds = new Set(connectorBindingIds)
    for (const { bindingId } of selectedBindings) chatBindingIds.add(bindingId)
    return { connectorBindingIds: [...chatBindingIds], connectorProviders, additionalBindings }
}

/** App callbacks retain only graph grants, never a turn's chat selections. */
export function getAppConnectorGrants(enabledNodes: TXpertTeamNode[], visibleMiddlewareNodes: TXpertTeamNode[]) {
    const { connectorBindingIds, connectorProviders } = getVisibleConnectorScope(
        enabledNodes,
        visibleMiddlewareNodes,
        []
    )
    return { bindingIds: connectorBindingIds, providers: connectorProviders }
}
