import { QueryBus } from '@nestjs/cqrs'
import { ICopilot, ICopilotModel, resolveModelParameterOptions } from '@xpert-ai/contracts'
import { AIModelProviderNotFoundException, IAIModelProviderStrategy } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { AIModelGetProviderQuery } from '../../ai-model/queries/get-provider.query'
import { GetCopilotProviderModelQuery } from '../../copilot-provider/queries/get-model.query'
import { ensureCopilotModelContextSize } from './context-size'

// Use the same effective options for index creation and provider calls, including defaults and explicit opt-outs.
export async function resolveProviderModelConfiguration(
    queryBus: QueryBus,
    copilot: ICopilot,
    copilotModel: ICopilotModel
) {
    const modelName = copilotModel.model
    // Custom model
    const customModels = await queryBus.execute(
        new GetCopilotProviderModelQuery(copilot.modelProvider.id, { modelName })
    )

    const modelProvider = await queryBus.execute<AIModelGetProviderQuery, IAIModelProviderStrategy>(
        new AIModelGetProviderQuery(copilot.modelProvider.providerName)
    )

    if (!modelProvider) {
        throw new AIModelProviderNotFoundException(
            t('server-ai:Error.AIModelProviderNotFound', { name: copilot.modelProvider.providerName })
        )
    }

    ensureCopilotModelContextSize(copilotModel, modelProvider, modelName, customModels)

    const parameterRules =
        modelProvider
            .getModelManager(copilotModel.modelType)
            ?.getParameterRules(modelName, customModels[0]?.modelProperties) ?? []
    const resolvedCopilotModel = {
        ...copilotModel,
        options: resolveModelParameterOptions(copilotModel.options, parameterRules)
    }
    // Keep explicit unset markers on the reusable configuration, never on the provider request.
    copilotModel.options = resolveModelParameterOptions(copilotModel.options, parameterRules, {
        preserveUnset: true
    })

    return { customModels, modelProvider, resolvedCopilotModel }
}
