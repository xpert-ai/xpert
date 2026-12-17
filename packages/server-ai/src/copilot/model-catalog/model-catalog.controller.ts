import { BadRequestException, Controller, Get, Param, Query, UseGuards, UseInterceptors } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AiModelTypeEnum, DefaultModelRole, defaultModelRoleSchema, ParameterRule } from '@xpert-ai/contracts'
import { TenantScopeGuard, TransformInterceptor, UUIDValidationPipe, ZodValidationPipe } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { CopilotDto, CopilotWithProviderDto } from '../dto'
import { CopilotModelCatalogService } from './model-catalog.service'
import { ModelParameterRulesInput, modelParameterRulesSchema } from './model-parameter-rules.schema'

// Global authentication and live scope checks precede per-user model authorization.
// Keep this separate from the provider-management controller and its inherited CRUD routes.
@ApiTags('Copilot')
@ApiBearerAuth()
@Controller()
@UseGuards(TenantScopeGuard)
@UseInterceptors(TransformInterceptor)
export class CopilotModelCatalogController {
    constructor(private readonly service: CopilotModelCatalogService) {}

    @Get('models')
    async getModels(@Query('type') type: AiModelTypeEnum): Promise<CopilotWithProviderDto[]> {
        return this.service.getModels(type)
    }

    @Get(['default-models/:role', 'availables/:role'])
    getDefaultModel(
        @Param(
            'role',
            new ZodValidationPipe(
                defaultModelRoleSchema,
                () => new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            )
        )
        role: DefaultModelRole
    ): Promise<CopilotDto | null> {
        return this.service.getDefaultModel(role)
    }

    @Get('models/:copilotId/parameter-rules')
    getParameterRules(
        @Param('copilotId', UUIDValidationPipe) copilotId: string,
        @Query(
            new ZodValidationPipe(
                modelParameterRulesSchema,
                () =>
                    new BadRequestException({
                        code: 'model_parameter_rules_invalid',
                        message: t('server-ai:Error.ModelParameterRulesInvalid')
                    })
            )
        )
        input: ModelParameterRulesInput
    ): Promise<ParameterRule[]> {
        return this.service.getParameterRules(copilotId, input)
    }
}
