import { ICopilot, ICopilotProviderModel } from '@xpert-ai/contracts'
import { IAIModelProviderStrategy, normalizeContextSize } from '@xpert-ai/plugin-sdk'
import { IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs'
import { AIModelGetProviderQuery } from '../../../ai-model/queries/index'
import { CopilotGetOneQuery } from '../../../copilot/queries/index'
import { GetCopilotProviderModelQuery } from '../../../copilot-provider/queries/index'
import { ensureCopilotModelContextSize } from '../../utils/context-size'
import { GetCopilotModelContextSizeQuery } from '../get-context-size.query'

@QueryHandler(GetCopilotModelContextSizeQuery)
export class GetCopilotModelContextSizeHandler implements IQueryHandler<GetCopilotModelContextSizeQuery> {
    constructor(private readonly queryBus: QueryBus) {}

    async execute({ tenantId, model }: GetCopilotModelContextSizeQuery): Promise<number | undefined> {
        const configured = normalizeContextSize(model.options?.context_size)
        if (configured) return configured
        if (!tenantId || !model.copilotId || !model.model) return undefined
        const copilot = await this.queryBus.execute<CopilotGetOneQuery, ICopilot>(
            new CopilotGetOneQuery(tenantId, model.copilotId, ['modelProvider'])
        )
        if (!copilot?.modelProvider) return undefined
        const provider = await this.queryBus.execute<AIModelGetProviderQuery, IAIModelProviderStrategy>(
            new AIModelGetProviderQuery(copilot.modelProvider.providerName)
        )
        if (!provider) return undefined
        const custom = await this.queryBus.execute<GetCopilotProviderModelQuery, ICopilotProviderModel[]>(
            new GetCopilotProviderModelQuery(copilot.modelProvider.id, {
                modelName: model.model,
                modelType: model.modelType
            })
        )
        // Share runtime precedence without creating a model client or mutating the published configuration.
        return ensureCopilotModelContextSize({ ...model, options: { ...model.options } }, provider, model.model, custom)
    }
}
