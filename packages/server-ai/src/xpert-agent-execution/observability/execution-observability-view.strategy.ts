import { Injectable } from '@nestjs/common'
import { ExecutionObservabilityRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { ViewOperations } from '@xpert-ai/server-core'
import { ExecutionObservationService } from './observation.service'
import { ViewCapabilityStrategy } from '../../view-extension/view-capability-strategy.decorator'
import type { ViewCapabilityStrategyContext } from '../../view-extension/view-capability-strategy.registry'

@Injectable()
@ViewCapabilityStrategy(ExecutionObservabilityRuntimeCapability.id)
export class ExecutionObservabilityViewStrategy {
    constructor(private readonly observations: ExecutionObservationService) {}

    bind(context: ViewCapabilityStrategyContext) {
        const { view, scope } = context
        if (
            context.resolvedProvider !== 'execution_observability.analytics' ||
            context.requiredFeature !== 'execution-observability' ||
            (view.operation !== ViewOperations.ReadData &&
                !(view.operation === ViewOperations.ExecuteAction && view.actionKey))
        )
            return

        const { get, query, summary, overview, workspaces, conversations } = this.observations.createScopedApi(scope)
        return { get, query, summary, overview, workspaces, conversations }
    }
}
