import { ProviderManagement } from '../../copilot/provider-management.guard'
import { ProviderEditGuard } from '../access/provider-edit.guard'
import { modelImportSchema, ModelImportInput } from '@xpert-ai/contracts'
import { UUIDValidationPipe, ZodValidationPipe } from '@xpert-ai/server-core'
import { BadRequestException, Body, Controller, Get, Param, Post } from '@nestjs/common'
import { t } from 'i18next'
import { ModelDiscoveryService } from './model-discovery.service'

@Controller(':providerId/model-discovery')
@ProviderManagement(ProviderEditGuard)
export class ModelDiscoveryController {
    constructor(private readonly service: ModelDiscoveryService) {}

    @Get()
    discover(@Param('providerId', UUIDValidationPipe) providerId: string) {
        return this.service.discover(providerId)
    }

    @Post()
    importModels(
        @Param('providerId', UUIDValidationPipe) providerId: string,
        @Body(
            new ZodValidationPipe(
                modelImportSchema,
                () => new BadRequestException(t('server-ai:Error.ModelDiscoverySelectionInvalid'))
            )
        )
        input: ModelImportInput
    ) {
        return this.service.importModels(providerId, input)
    }
}
