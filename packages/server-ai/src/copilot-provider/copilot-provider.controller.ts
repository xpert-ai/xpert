import { providerListOptions } from './access/connection-query-scope'
import { providerVisibilityOnCreate } from '../copilot/provider-access'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AiModelTypeEnum,
    AIPermissionsEnum,
    IAiProviderEntity,
    IPagination,
    ICopilot,
    ICopilotProvider,
    ICopilotProviderModel,
    ProviderModelCatalog,
    ProviderCredentialValidationTarget,
    providerCredentialValidationTargetSchema
} from '@xpert-ai/contracts'
import {
    CrudController,
    PaginationParams,
    ParseJsonPipe,
    Permissions,
    TransformInterceptor,
    UUIDValidationPipe,
    ZodValidationPipe
} from '@xpert-ai/server-core'
import {
    Body,
    Controller,
    ForbiddenException,
    Get,
    Header,
    HttpCode,
    HttpStatus,
    Param,
    Patch,
    Post,
    Put,
    Delete,
    Query,
    UseInterceptors,
    Inject,
    BadRequestException
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { DeleteResult, UpdateResult } from 'typeorm'
import { ListBuiltinModelsQuery, ListModelProvidersQuery } from '../ai-model'
import { CopilotProvider } from './copilot-provider.entity'
import { CopilotProviderService } from './copilot-provider.service'
import { CopilotProviderDto, CopilotProviderPublicDto } from './dto'
import { CopilotProviderModel } from './models/copilot-provider-model.entity'
import { CopilotProviderModelService } from './models/copilot-provider-model.service'
import { CopilotProviderUpsertCommand } from './commands'
import { ConfigService } from '@xpert-ai/server-config'
import { CopilotProviderModelParameterRulesQuery } from './queries/model-parameter-rules.query'
import { AIProvidersService } from '../ai-model'
import type { IAIModelProviderStrategy } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { ProviderManagement } from '../copilot/provider-management.guard'
import { ProviderEditGuard } from './access/provider-edit.guard'
import { publicConnectionProvider } from './access/public-connection'
import { pick } from 'lodash'
import {
    connectionTest,
    connectionUpdate,
    ConnectionTest,
    ConnectionUpdate,
    invalidSettings,
    privateRevision,
    privateSettings
} from './private-connection'

type ProviderWriteInput = Partial<ICopilotProvider> & {
    validationTarget?: ProviderCredentialValidationTarget
    connectionName?: string
    visibility?: ICopilot['visibility']
}
const validationTargetPipe = new ZodValidationPipe(
    providerCredentialValidationTargetSchema.optional(),
    () => new BadRequestException(t('server-ai:Error.ProviderCredentialCheckInvalid'))
)

@ApiTags('CopilotProvider')
@ApiBearerAuth()
@UseInterceptors(TransformInterceptor)
@Controller()
@Permissions(AIPermissionsEnum.COPILOT_EDIT)
export class CopilotProviderController extends CrudController<CopilotProvider> {
    override async findById(id: string): Promise<CopilotProvider> {
        return publicConnectionProvider(await this.service.findOne(id))
    }

    @Get()
    override async findAll(
        @Query('data', ParseJsonPipe) filter?: PaginationParams<CopilotProvider>,
        @Query('$where', ParseJsonPipe) where?: PaginationParams<CopilotProvider>['where'],
        @Query('$relations', ParseJsonPipe) _relations?: PaginationParams<CopilotProvider>['relations'],
        @Query('$order', ParseJsonPipe) order?: PaginationParams<CopilotProvider>['order'],
        @Query('$take') take?: number,
        @Query('$skip') skip?: number
    ): Promise<IPagination<CopilotProvider>> {
        const result = await this.service.findAll(
            providerListOptions({
                where: where ?? filter?.where,
                order: order ?? filter?.order,
                skip: skip ?? filter?.skip,
                take: take ?? filter?.take
            })
        )
        return { ...result, items: result.items.map(publicConnectionProvider) }
    }

    @Get('pagination')
    override async pagination(
        @Query('data', ParseJsonPipe) filter?: PaginationParams<CopilotProvider>
    ): Promise<IPagination<CopilotProvider>> {
        const result = await this.service.paginate(providerListOptions(filter))
        return { ...result, items: result.items.map(publicConnectionProvider) }
    }

    @Get('my')
    override async findMyAll(
        @Query('data', ParseJsonPipe) params: PaginationParams<CopilotProvider>
    ): Promise<IPagination<CopilotProvider>> {
        const result = await this.service.findMyAll(providerListOptions(params))
        return { ...result, items: result.items.map(publicConnectionProvider) }
    }

    @Delete(':id')
    @HttpCode(HttpStatus.ACCEPTED)
    @ProviderManagement(ProviderEditGuard)
    async delete(@Param('id', UUIDValidationPipe) id: string) {
        return this.service.delete(id)
    }

    @Inject(ConfigService)
    private readonly configService: ConfigService
    @Inject(AIProvidersService)
    private readonly providersService: AIProvidersService

    get baseUrl() {
        return this.configService.get('baseUrl') as string
    }

    constructor(
        private readonly service: CopilotProviderService,
        private readonly modelService: CopilotProviderModelService,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus
    ) {
        super(service)
    }

    @ProviderManagement()
    @Post()
    async create(
        @Body() entity: ProviderWriteInput,
        @Body('validationTarget', validationTargetPipe) validationTarget?: ProviderCredentialValidationTarget
    ) {
        const { connectionName, providerName, credentials, copilotId } = entity
        if (
            entity.id ||
            entity.copilot ||
            'createdById' in entity ||
            (copilotId && 'visibility' in entity) ||
            'tenantId' in entity ||
            'organizationId' in entity
        )
            throw new BadRequestException(t('server-ai:Error.ProviderAccessDenied'))
        // A pre-existing Copilot is the legacy, editor-only setup flow.
        if ((copilotId || !connectionName) && !RequestContext.hasPermission(AIPermissionsEnum.COPILOT_EDIT, false))
            throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
        if (!copilotId && !connectionName) throw new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
        const visibility = copilotId ? undefined : providerVisibilityOnCreate(entity.visibility)
        const saved = await this.commandBus.execute(
            new CopilotProviderUpsertCommand(
                { providerName, credentials, copilotId },
                validationTarget,
                connectionName,
                visibility
            )
        )
        return publicConnectionProvider(saved)
    }

    private async privateProvider(id: string, revision?: string) {
        const provider = await this.service.findOne(id, { relations: ['copilot'] })
        privateRevision(provider, provider.copilot, revision)
        return provider
    }

    private editor(provider: CopilotProvider) {
        const strategy = this.providersService.getProvider(
            provider.providerName,
            true,
            RequestContext.getOrganizationId()
        )
        return privateSettings(provider, strategy)
    }

    @ProviderManagement(ProviderEditGuard)
    @Get(':id/connection-settings')
    @Header('Cache-Control', 'no-store')
    async getConnectionSettings(@Param('id', UUIDValidationPipe) id: string) {
        return this.editor(await this.privateProvider(id)).settings
    }

    @ProviderManagement(ProviderEditGuard)
    @Post(':id/connection-settings/test')
    @HttpCode(HttpStatus.OK)
    async testConnectionSettings(
        @Param('id', UUIDValidationPipe) id: string,
        @Body(new ZodValidationPipe(connectionTest, invalidSettings)) input: ConnectionTest
    ) {
        const provider = await this.privateProvider(id, input.revision)
        await this.editor(provider).validate(input)
        return { verified: true }
    }

    @ProviderManagement(ProviderEditGuard)
    @Patch(':id/connection-settings')
    async updateConnectionSettings(
        @Param('id', UUIDValidationPipe) id: string,
        @Body(new ZodValidationPipe(connectionUpdate, invalidSettings)) input: ConnectionUpdate
    ) {
        const provider = await this.privateProvider(id, input.revision)
        const credentials = Object.keys(input.changes ?? {}).length
            ? await this.editor(provider).validate(input)
            : undefined
        await this.service.updatePrivateConnection(provider, input.revision, input.connectionName, credentials)
        return { updated: true }
    }

    @ProviderManagement(ProviderEditGuard)
    @Put(':id')
    async update(
        @Param('id', UUIDValidationPipe) id: string,
        @Body() entity: ProviderWriteInput,
        @Body('validationTarget', validationTargetPipe) validationTarget?: ProviderCredentialValidationTarget
    ) {
        const { providerName, credentials, connectionName } = entity
        if ('createdById' in entity || 'visibility' in entity || entity.copilot)
            throw new BadRequestException(t('server-ai:Error.ProviderAccessDenied'))
        const saved = await this.commandBus.execute(
            new CopilotProviderUpsertCommand({ id, providerName, credentials }, validationTarget, connectionName)
        )
        return publicConnectionProvider(saved)
    }

    @ProviderManagement(ProviderEditGuard)
    @Get(':id')
    async findOneById(
        @Param('id', UUIDValidationPipe) id: string
    ): Promise<CopilotProviderDto | CopilotProviderPublicDto> {
        const organizationId = RequestContext.getOrganizationId()
        const one = await this.service.findOne(id, { relations: ['copilot'] })
        if (one) {
            const providers = await this.queryBus.execute<ListModelProvidersQuery, IAiProviderEntity[]>(
                new ListModelProvidersQuery([one.providerName])
            )
            if (providers[0]) {
                one.provider = providers[0]
            }

            if (organizationId && !one.organizationId) {
                return new CopilotProviderPublicDto(one, this.baseUrl)
            }
            return new CopilotProviderDto(one, this.baseUrl)
        }
        return null
    }

    /**
     * Get parameters schema for (LLM) ai model and provider
     *
     * @param providerId
     * @param model
     * @returns
     */
    @Get(':providerId/model-parameter-rules')
    async getModelParameters(
        @Param('providerId', UUIDValidationPipe) providerId: string,
        @Query('model') model: string,
        @Query('modelType') modelType: AiModelTypeEnum
    ) {
        return this.queryBus.execute(
            new CopilotProviderModelParameterRulesQuery(providerId, modelType || AiModelTypeEnum.LLM, model)
        )
    }

    @ProviderManagement(ProviderEditGuard)
    @Get(':providerId/model')
    async getProviderModels(
        @Param('providerId', UUIDValidationPipe) providerId: string
    ): Promise<ProviderModelCatalog> {
        const provider = await this.service.findOneInOrganizationOrTenant(providerId, { relations: ['models'] })
        const models = await this.queryBus.execute(new ListBuiltinModelsQuery(provider.providerName))
        const strategy: IAIModelProviderStrategy = this.providersService.getProvider(provider.providerName)
        return {
            builtin: models,
            custom: provider.models,
            discoverySupported: typeof strategy?.discoverModels === 'function',
            modelDiscovery: provider.options?.modelDiscovery,
            enabledModels: provider.options?.enabledModels
        }
    }

    /**
     * Create custom model for provider
     *
     * @param providerId Model provider ID
     * @param entity Custom Model
     * @returns
     */
    @ProviderManagement(ProviderEditGuard)
    @Post(':providerId/model')
    async createProviderModel(
        @Param('providerId', UUIDValidationPipe) providerId: string,
        @Body() entity?: Partial<ICopilotProviderModel>
    ): Promise<CopilotProviderModel> {
        try {
            return await this.modelService.upsertModel({
                ...pick(entity, 'providerName', 'modelName', 'modelProperties', 'modelType'),
                providerId
            })
        } catch (error) {
            throw new BadRequestException(error.message)
        }
    }

    @ProviderManagement(ProviderEditGuard)
    @Get(':providerId/model/:id')
    async findOneModelById(
        @Param('providerId', UUIDValidationPipe) providerId: string,
        @Param('id', UUIDValidationPipe) id: string
    ): Promise<CopilotProviderModel> {
        await this.service.findOne(providerId)
        const model = await this.modelService.findOne(id)
        if (model.providerId !== providerId) {
            throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
        }
        return model
    }

    @ProviderManagement(ProviderEditGuard)
    @Put(':providerId/model/:id')
    async updateProviderModel(
        @Param('providerId', UUIDValidationPipe) providerId: string,
        @Param('id', UUIDValidationPipe) id: string,
        @Body() entity?: Partial<ICopilotProviderModel>
    ): Promise<CopilotProviderModel | UpdateResult> {
        return this.modelService.upsertModel({
            ...pick(entity, 'providerName', 'modelName', 'modelProperties', 'modelType'),
            id,
            providerId
        })
    }

    @ProviderManagement(ProviderEditGuard)
    @Delete(':providerId/model/:id')
    async deleteProviderModel(
        @Param('providerId', UUIDValidationPipe) providerId: string,
        @Param('id', UUIDValidationPipe) id: string
    ): Promise<DeleteResult> {
        return this.modelService.deleteModel(id, providerId)
    }
}
