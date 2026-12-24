import { ForbiddenException, Injectable } from '@nestjs/common'
import { ConnectorRuntimeCapability, type ConnectorRuntimeApi } from '@xpert-ai/plugin-sdk'
import { ViewOperations } from '@xpert-ai/server-core'
import { getConnectorMiddlewareScope } from '../shared/agent/connector-runtime'
import { ConnectorService } from './connector.service'
import { ViewCapabilityStrategy } from '../view-extension/view-capability-strategy.decorator'
import type { ViewCapabilityStrategyContext } from '../view-extension/view-capability-strategy.registry'

function denied(): never {
    throw new ForbiddenException()
}

function text(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Binds connector credentials only for an explicitly permissioned View callback. */
@Injectable()
@ViewCapabilityStrategy(ConnectorRuntimeCapability.id)
export class ConnectorCredentialViewStrategy {
    constructor(private readonly connectors: ConnectorService) {}

    bind(context: ViewCapabilityStrategyContext): Pick<ConnectorRuntimeApi, 'getConnectorCredential'> | undefined {
        const permission = context.runtimePermissions?.find(
            ({ capability }) => capability === ConnectorRuntimeCapability.id
        )
        if (!permission?.operations.includes('getConnectorCredential')) return

        const read = context.view.operation === ViewOperations.ReadData
        const action = context.view.operation === ViewOperations.ExecuteAction && !!context.view.actionKey
        if (!read && !action) return

        const grants = getConnectorMiddlewareScope([...context.nodes], [])
        const connectorId = text(context.options?.connectorId)
        const pinnedProvider = connectorId ? grants.pinnedProviders.get(connectorId) : undefined
        if (connectorId && !pinnedProvider) return

        const api = this.connectors.createScopedApi({
            ...context.scope,
            connectorBindingIds: connectorId ? [connectorId] : [],
            connectorProviders: connectorId ? [] : grants.connectorProviders
        })
        return {
            getConnectorCredential: (input) => {
                const provider = text(input.provider)
                if (
                    !context.scope.workspaceId ||
                    input.workspaceId !== context.scope.workspaceId ||
                    !provider ||
                    input.bindingId !== undefined ||
                    input.connectorId !== connectorId ||
                    (connectorId ? provider !== pinnedProvider : !grants.connectorProviders.includes(provider))
                )
                    return denied()
                return api.getConnectorCredential({
                    workspaceId: context.scope.workspaceId,
                    provider,
                    ...(connectorId ? { connectorId } : {})
                })
            }
        }
    }
}
