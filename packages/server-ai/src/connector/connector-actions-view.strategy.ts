import { Injectable } from '@nestjs/common'
import { ConnectorActionsRuntimeCapability, type ConnectorActionsScopedApi } from '@xpert-ai/plugin-sdk'
import { ViewOperations } from '@xpert-ai/server-core'
import { getConnectorMiddlewareScope } from '../shared/agent/connector-runtime'
import { ConnectorActionsRuntimeService } from './connector-actions.service'
import { ViewCapabilityStrategy } from '../view-extension/view-capability-strategy.decorator'
import type { ViewCapabilityStrategyContext } from '../view-extension/view-capability-strategy.registry'

/** Binds graph-authorized connector actions for one View callback. */
@Injectable()
@ViewCapabilityStrategy(ConnectorActionsRuntimeCapability.id)
export class ConnectorActionsViewStrategy {
    constructor(private readonly connectorActions: ConnectorActionsRuntimeService) {}

    bind(context: ViewCapabilityStrategyContext): Partial<ConnectorActionsScopedApi> | undefined {
        const { view, scope, nodes, isDraft } = context
        const read = view.operation === ViewOperations.ReadData
        const action = view.operation === ViewOperations.ExecuteAction && !!view.actionKey
        if (!read && !action) return

        const operations = context.runtimePermissions?.find(
            (permission) => permission.capability === ConnectorActionsRuntimeCapability.id
        )?.operations
        const canList = context.runtimePermissions === undefined || operations?.includes('listActions')
        const canInvoke = action && (context.runtimePermissions === undefined || operations?.includes('invoke'))
        if (!canList && !canInvoke) return

        const grants = getConnectorMiddlewareScope([...nodes], [])
        if (!grants.connectorBindingIds.length && !grants.connectorProviders.length) return

        const api = this.connectorActions.createScopedApi(
            {
                ...scope,
                connectorBindingIds: grants.connectorBindingIds,
                connectorProviders: grants.connectorProviders
            },
            isDraft ? grants : undefined
        )
        return {
            ...(canList ? { listActions: api.listActions } : {}),
            ...(canInvoke ? { invoke: api.invoke } : {})
        }
    }
}
