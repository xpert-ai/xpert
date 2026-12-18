import { ForbiddenException, Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { AiModelTypeEnum, DefaultModelRole, ICopilot, ParameterRule } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ConfigService } from '@xpert-ai/server-config'
import { t } from 'i18next'
import { CopilotProviderModelParameterRulesQuery } from '../../copilot-provider/queries/model-parameter-rules.query'
import { CopilotDto, CopilotWithProviderDto } from '../dto'
import { CopilotModelCatalogMode, FindCopilotModelsQuery } from '../queries/copilot-model-find.query'
import { ResolveDefaultModelQuery } from '../queries/resolve-default-model.query'
import { ModelParameterRulesInput } from './model-parameter-rules.schema'

@Injectable()
export class CopilotModelCatalogService {
    constructor(
        private readonly queryBus: QueryBus,
        private readonly configService: ConfigService
    ) {}

    getModels(type: AiModelTypeEnum): Promise<CopilotWithProviderDto[]> {
        return this.queryBus.execute(new FindCopilotModelsQuery(type, CopilotModelCatalogMode.Available))
    }

    async getDefaultModel(role: DefaultModelRole): Promise<CopilotDto | null> {
        const copilot = await this.queryBus.execute<ResolveDefaultModelQuery, ICopilot | null>(
            new ResolveDefaultModelQuery(RequestContext.currentTenantId(), RequestContext.getOrganizationId(), role, [
                'copilotModel'
            ])
        )
        return copilot ? new CopilotDto(copilot, this.configService.get('baseUrl') as string) : null
    }

    async getParameterRules(copilotId: string, input: ModelParameterRulesInput): Promise<ParameterRule[]> {
        // Recheck the live, scoped catalog; client-supplied provider IDs cannot establish model access.
        const catalog = await this.getModels(input.modelType)
        const connection = catalog.find((item) => item.id === copilotId)
        const model = connection?.providerWithModels.models.find(
            (item) => item.model === input.model && item.model_type === input.modelType
        )
        if (!model || !connection.modelProvider?.id) {
            throw new ForbiddenException({
                code: 'model_parameter_rules_forbidden',
                message: t('server-ai:Error.ModelParameterRulesForbidden')
            })
        }
        return this.queryBus.execute(
            new CopilotProviderModelParameterRulesQuery(connection.modelProvider.id, input.modelType, input.model)
        )
    }
}
