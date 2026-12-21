import {
    AiModelTypeEnum,
    DefaultModelRole,
    ICopilot,
    ModelFeature,
    PluginApplicationModelOption,
    TCopilotModel
} from '@xpert-ai/contracts'
import { QueryBus } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { CopilotWithProviderDto } from '../../copilot/dto'
import { FindCopilotModelsQuery, CopilotModelCatalogMode, ResolveDefaultModelQuery } from '../../copilot/queries'
import { currentServiceOperation } from '../../shared/service-operation'
import { modelSelectionMetadata } from '../../copilot-model/model-selection-metadata'
import type { TemplateModelCatalog } from '../../xpert-template/capabilities/template-model-option'

/** Returns only models visible through the current request's governed model query. */
export async function applicationModelOptions(
    queries: QueryBus,
    modelType: AiModelTypeEnum,
    requiredFeature?: ModelFeature,
    templateCatalog?: TemplateModelCatalog
): Promise<PluginApplicationModelOption[]> {
    const subjectId = currentServiceOperation()?.subjectId
    // A service operation additionally restricts private connections to its subject.
    const copilots =
        templateCatalog && modelType === AiModelTypeEnum.LLM && subjectId === undefined
            ? await templateCatalog.list()
            : await queries.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
                  new FindCopilotModelsQuery(modelType, CopilotModelCatalogMode.Available, subjectId)
              )
    return copilots.flatMap((copilot) =>
        copilot.providerWithModels.models
            .filter(
                (model) =>
                    model.model_type === modelType && (!requiredFeature || model.features?.includes(requiredFeature))
            )
            .map((model) => ({
                id: `${copilot.id}/${encodeURIComponent(model.model)}`,
                copilotId: copilot.id,
                model: model.model,
                label: model.label,
                modelType: model.model_type,
                ...modelSelectionMetadata(copilot, model, RequestContext.getLanguageCode())
            }))
    )
}

/** Resolves the governed role default only when it remains an authorized application option. */
export async function applicationDefaultModel(
    queries: QueryBus,
    role: DefaultModelRole,
    options: PluginApplicationModelOption[]
): Promise<{ option: PluginApplicationModelOption; config: TCopilotModel } | null> {
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId()
    if (!tenantId || !organizationId || !options.length) return null
    const copilot = await queries.execute<ResolveDefaultModelQuery, ICopilot | null>(
        new ResolveDefaultModelQuery(tenantId, organizationId, role)
    )
    const copilotId = copilot?.id?.trim()
    const model = copilot?.copilotModel?.model?.trim()
    if (!copilotId || !model) return null
    const option = options.find((item) => item.id === `${copilotId}/${encodeURIComponent(model)}`)
    return option
        ? {
              option,
              config: {
                  copilotId,
                  model,
                  modelType: option.modelType,
                  ...(copilot.copilotModel.options ? { options: structuredClone(copilot.copilotModel.options) } : {})
              }
          }
        : null
}
