import { scopedProviderWhere } from '../access/connection-query-scope'
import { configuredModelSource, ICopilotProviderModel, modelConfigurationSchema } from '@xpert-ai/contracts'
import { TenantOrganizationAwareCrudService, User } from '@xpert-ai/server-core'
import { IAIModelProviderStrategy } from '@xpert-ai/plugin-sdk'
import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { FindManyOptions, FindOptionsWhere, IsNull, Not, Repository } from 'typeorm'
import { t } from 'i18next'
import { AIModelGetProviderQuery } from '../../ai-model'
import { CopilotProviderModel } from './copilot-provider-model.entity'
import { CopilotProviderService } from '../copilot-provider.service'
import { ModelAccessService } from '../../model-access'

@Injectable()
export class CopilotProviderModelService extends TenantOrganizationAwareCrudService<CopilotProviderModel> {
    override paginate(filter?: FindManyOptions<CopilotProviderModel>) {
        return this.findAll(filter)
    }

    override countBy(where?: FindOptionsWhere<CopilotProviderModel>) {
        return this.count({ where })
    }

    protected override findConditionsWithTenantByUser(user: User) {
        return {
            ...super.findConditionsWithTenantByUser(user),
            provider: scopedProviderWhere()
        }
    }
    protected override findConditionsWithTenant(
        user: User,
        where?: FindOptionsWhere<CopilotProviderModel> | FindOptionsWhere<CopilotProviderModel>[]
    ) {
        const scoped = super.findConditionsWithTenant(user, where)
        return (Array.isArray(scoped) ? scoped : [scoped]).map((condition) => ({
            ...condition,
            provider: scopedProviderWhere(condition.provider)
        }))
    }
    constructor(
        @InjectRepository(CopilotProviderModel)
        repository: Repository<CopilotProviderModel>,
        private readonly providerService: CopilotProviderService,
        private readonly queryBus: QueryBus,
        private readonly modelAccessService: ModelAccessService
    ) {
        super(repository)
    }

    /**
     * Creates or updates a CopilotProviderModel entity.
     *
     * - When creating, model properties must be provided.
     * - Validates model credentials using the provider's model manager.
     * - If an ID is present, updates the existing entity; otherwise, creates a new one.
     *
     * @param entity - Partial data for the CopilotProviderModel to upsert.
     * @returns The created or updated CopilotProviderModel entity.
     * @throws {HttpException} If model properties are missing during creation.
     */
    async upsertModel(entity: Partial<ICopilotProviderModel>) {
        let previous = entity.id ? await this.findOne(entity.id) : null
        if (previous && previous.providerId !== entity.providerId)
            throw new HttpException(t('server-ai:Error.ProviderAccessDenied'), HttpStatus.FORBIDDEN)
        const modelProperties = entity.modelProperties
        const providerId = entity.providerId
        // Must provide model credentials when create custom model
        if (!entity.id && !modelProperties) {
            throw new HttpException(`Must provide model properties when create`, HttpStatus.FORBIDDEN)
        }

        if (!entity.modelName) {
            throw new HttpException(`Must provide model name when create`, HttpStatus.FORBIDDEN)
        }

        const copilotProvider = await this.providerService.findOne(providerId)

        // Model name must be unique
        let existingModel: CopilotProviderModel
        try {
            existingModel = await this.findOneByWhereOptions({
                modelName: entity.modelName,
                providerId,
                id: entity.id ? Not(entity.id) : Not(IsNull())
            })
        } catch {
            // ignore not found
        }
        if (existingModel && existingModel.id !== entity.id) {
            if (
                !entity.id &&
                existingModel.modelType === entity.modelType &&
                configuredModelSource(existingModel) === 'discovered'
            ) {
                // A manual override replaces the imported configuration in place, keeping picker references stable.
                previous = existingModel
                entity.id = existingModel.id
                entity.modelProperties = { ...existingModel.modelProperties, ...modelProperties }
            } else {
                throw new HttpException(
                    t('server-ai:Error.ModelNameExists', { modelName: entity.modelName }),
                    HttpStatus.FORBIDDEN
                )
            }
        }

        if (entity.modelProperties?.model_configuration != null) {
            const parsed = modelConfigurationSchema.safeParse(entity.modelProperties.model_configuration)
            if (!parsed.success || parsed.data.modelType !== entity.modelType) {
                throw new HttpException(t('server-ai:Error.ModelDiscoverySelectionInvalid'), HttpStatus.BAD_REQUEST)
            }
            entity.modelProperties = { ...entity.modelProperties, model_configuration: parsed.data }
        }
        if (entity.modelProperties) {
            // Configuration precedence and upstream identity are separate: editing an import must not bypass availability.
            entity.modelProperties = { ...entity.modelProperties, configuration_source: 'manual' }
            if (previous?.modelProperties?.discovery_model_id) {
                entity.modelProperties.discovery_model_id = previous.modelProperties.discovery_model_id
            } else {
                delete entity.modelProperties.discovery_model_id
            }
        }

        // Validate model credentials
        if (modelProperties) {
            const providerInstance = await this.queryBus.execute<AIModelGetProviderQuery, IAIModelProviderStrategy>(
                new AIModelGetProviderQuery(copilotProvider.providerName)
            )
            const modelManager = providerInstance.getModelManager(entity.modelType)
            await modelManager.validateCredentials(entity.modelName, {
                ...(copilotProvider.credentials ?? {}),
                ...(entity.modelProperties ?? {})
            })
            if (!entity.id)
                await this.providerService.initializeEnabledModels(
                    providerId,
                    providerInstance.getProviderModels() ?? []
                )
        }

        if (entity.id) {
            await this.update(entity.id, entity)
            const saved = await this.findOne(entity.id)
            if (
                previous?.modelName &&
                previous.modelType &&
                (previous.modelName !== saved.modelName || previous.modelType !== saved.modelType)
            ) {
                await this.closePreviousModelAccess(previous, copilotProvider.copilotId)
            }
            return saved
        }
        return await this.create(entity)
    }

    async deleteModel(id: string, providerId: string) {
        const model = await this.findOne(id)
        if (model.providerId !== providerId)
            throw new HttpException(t('server-ai:Error.ProviderAccessDenied'), HttpStatus.FORBIDDEN)
        const provider = await this.providerService.findOne(providerId)
        // DELETE cannot join the provider and Copilot. Pin the scoped row returned by the ownership check.
        const result = await this.repository.delete({
            id,
            tenantId: model.tenantId,
            organizationId: model.organizationId ?? IsNull(),
            providerId
        })
        await this.closePreviousModelAccess(model, provider.copilotId)
        return result
    }

    private async closePreviousModelAccess(model: CopilotProviderModel, copilotId?: string | null) {
        if (!copilotId || !model.tenantId || !model.modelName || !model.modelType) {
            return
        }
        await this.modelAccessService.handleConfiguredModelDeleted({
            tenantId: model.tenantId,
            copilotId,
            copilotModelId: model.modelName,
            modelType: model.modelType
        })
    }
}
