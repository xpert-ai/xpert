import { providerListOptions } from '../copilot-provider/access/connection-query-scope'
import { ProviderManagement } from './provider-management.guard'
import { providerActorId, assertProviderEdit } from './provider-access'
import { publicConnection } from '../copilot-provider/access/public-connection'
import { t } from 'i18next'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { UUIDValidationPipe, ZodValidationPipe } from '@xpert-ai/server-core'
import {
    IPagination,
    AiModelTypeEnum,
    AIPermissionsEnum,
    LegacyProviderRole,
    DefaultModelRole,
    defaultModelRoleSchema,
    defaultModelDefinition,
    legacyProviderRoleSchema,
    IAiProviderEntity,
    ICopilot,
    ICopilotModel
} from '@xpert-ai/contracts'
import { ConfigService } from '@xpert-ai/server-config'
import {
    CrudController,
    PaginationParams,
    ParseJsonPipe,
    PermissionGuard,
    Permissions,
    TransformInterceptor
} from '@xpert-ai/server-core'
import {
    ForbiddenException,
    BadRequestException,
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Inject,
    Param,
    Post,
    Put,
    Query,
    UseGuards,
    UseInterceptors
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { DeepPartial } from 'typeorm'
import { AiProviderDto, ListModelProvidersQuery } from '../ai-model'
import {
    StatisticsAverageSessionInteractionsQuery,
    StatisticsDailyConvQuery,
    StatisticsDailyEndUsersQuery,
    StatisticsDailyMessagesQuery,
    StatisticsModelsQuery,
    StatisticsTokenCostQuery,
    StatisticsTokensPerSecondQuery,
    StatisticsUserSatisfactionRateQuery
} from '../chat-conversation/queries'
import { Copilot } from './copilot.entity'
import { CopilotService } from './copilot.service'
import { CopilotDto, CopilotWithProviderDto } from './dto'
import {
    CopilotModelCatalogMode,
    ResolveDefaultModelQuery,
    FindCopilotModelsQuery,
    ModelParameterRulesQuery
} from './queries'
import { GeneratePromptCommand } from './commands/'
import { MembershipService } from '../membership'
import { PrimaryModelSmokeService } from './primary-model-smoke.service'
import { CopilotRoleDefaultService } from './role-defaults/role-default.service'

@ApiTags('Copilot')
@ApiBearerAuth()
@UseInterceptors(TransformInterceptor)
@Controller()
@Permissions(AIPermissionsEnum.COPILOT_EDIT)
export class CopilotController extends CrudController<Copilot> {
    @Get('pagination')
    override async pagination(
        @Query('data', ParseJsonPipe) filter?: PaginationParams<Copilot>
    ): Promise<IPagination<Copilot>> {
        const result = await this.service.paginate(providerListOptions(filter))
        return { ...result, items: result.items.map(publicConnection) }
    }

    @Get('my')
    override async findMyAll(
        @Query('data', ParseJsonPipe) params: PaginationParams<Copilot>
    ): Promise<IPagination<Copilot>> {
        const result = await this.service.findMyAll(providerListOptions(params))
        return { ...result, items: result.items.map(publicConnection) }
    }

    @Get(':id/deletion-impact')
    @ProviderManagement()
    async deletionImpact(@Param('id', UUIDValidationPipe) id: string) {
        return this.service.deletionImpact(id)
    }

    @Delete(':id')
    @HttpCode(HttpStatus.ACCEPTED)
    @ProviderManagement()
    async delete(@Param('id', UUIDValidationPipe) id: string) {
        return this.service.delete(id)
    }

    @Get('default-models/:role/setup')
    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    async getDefaultSetup(
        @Param(
            'role',
            new ZodValidationPipe(
                defaultModelRoleSchema,
                () => new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            )
        )
        role: DefaultModelRole
    ) {
        const connection = await this.defaults.setupConnection(role)
        return connection ? new CopilotDto(connection, this.baseUrl) : null
    }

    @Post('default-models/:role/setup')
    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    async prepareDefaultSetup(
        @Param(
            'role',
            new ZodValidationPipe(
                defaultModelRoleSchema,
                () => new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            )
        )
        role: DefaultModelRole
    ) {
        const connection = await this.defaults.setupConnection(role)
        if (connection) {
            if (!connection.enabled) await this.service.update(connection.id, { enabled: true })
        } else {
            // Compatibility for the existing credential-first onboarding placeholder.
            const legacyRole = defaultModelDefinition(role).legacyRole
            if (!legacyRole) throw new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            await this.service.enableRole(legacyRole)
        }
        return this.getDefaultSetup(role)
    }
    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get(':id/references')
    async connectionReferences(@Param('id', UUIDValidationPipe) id: string) {
        return this.service.connectionReferences(id)
    }

    @Inject(PrimaryModelSmokeService)
    private readonly primaryModelSmoke: PrimaryModelSmokeService

    @Post('primary/verify')
    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @HttpCode(HttpStatus.NO_CONTENT)
    async verifyPrimaryModel(): Promise<void> {
        await this.primaryModelSmoke.verify()
    }
    @Inject(ConfigService)
    private readonly configService: ConfigService

    get baseUrl() {
        return this.configService.get('baseUrl') as string
    }

    constructor(
        private readonly service: CopilotService,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly membershipService: MembershipService,
        private readonly defaults: CopilotRoleDefaultService
    ) {
        super(service)
    }

    @ApiOperation({ summary: 'find all' })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Found records'
    })
    @ProviderManagement()
    @Get()
    async findAllCopilots(@Query('data', ParseJsonPipe) params: PaginationParams<Copilot>) {
        if (!RequestContext.hasPermission(AIPermissionsEnum.COPILOT_EDIT, false)) {
            const createdById = providerActorId()
            if (!createdById) throw new ForbiddenException()
            return this.service.findAllCopilots({ where: { visibility: 'private', createdById } })
        }
        return this.service.findAllCopilots(providerListOptions(params))
    }

    @ApiOperation({ summary: 'find all' })
    @ApiResponse({
        status: HttpStatus.OK,
        description: 'Found enabled records'
    })
    @Get('availables')
    async findAllAvalibles(): Promise<CopilotDto[]> {
        const items = await this.service.findAvailables()
        return items.map((item) => new CopilotDto(item, this.baseUrl))
    }

    @Get(['default-models/:role', 'availables/:role'])
    async findAvailableByRole(
        @Param(
            'role',
            new ZodValidationPipe(
                defaultModelRoleSchema,
                () => new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            )
        )
        role: DefaultModelRole
    ): Promise<CopilotDto | null> {
        const copilot = await this.queryBus.execute<ResolveDefaultModelQuery, ICopilot>(
            new ResolveDefaultModelQuery(RequestContext.currentTenantId(), RequestContext.getOrganizationId(), role, [
                'copilotModel'
            ])
        )

        return copilot ? new CopilotDto(copilot, this.baseUrl) : null
    }

    @Get('model-select-options')
    async getCopilotModelSelectOptions(@Query('type') type: AiModelTypeEnum) {
        const copilots = await this.queryBus.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
            new FindCopilotModelsQuery(type)
        )
        const items = []
        copilots.forEach((copilot) => {
            copilot.providerWithModels.models.forEach((model) => {
                items.push({
                    value: {
                        id: copilot.id + '/' + model.model,
                        copilotId: copilot.id,
                        provider: copilot.providerWithModels.provider,
                        model: model.model,
                        modelType: model.model_type
                    },
                    label: model.label
                })
            })
        })

        return items
    }

    @ApiOperation({ summary: 'Create new record' })
    @ApiResponse({
        status: HttpStatus.CREATED,
        description: 'The record has been successfully created.' /*, type: T*/
    })
    @ApiResponse({
        status: HttpStatus.BAD_REQUEST,
        description: 'Invalid input, The response body may contain clues as to what went wrong'
    })
    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @HttpCode(HttpStatus.CREATED)
    @Post()
    async create(@Body() entity: DeepPartial<Copilot>): Promise<Copilot> {
        return this.service.upsert(entity)
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Post('enable/:role')
    async enableCopilotRole(
        @Param(
            'role',
            new ZodValidationPipe(
                legacyProviderRoleSchema,
                () => new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            )
        )
        role: LegacyProviderRole
    ) {
        await this.service.enableRole(role)
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Post('disable/:role')
    async disableCopilotRole(
        @Param(
            'role',
            new ZodValidationPipe(
                legacyProviderRoleSchema,
                () => new BadRequestException(t('server-ai:Error.ModelDefaultInvalid'))
            )
        )
        role: LegacyProviderRole
    ) {
        const copilot = await this.service.findOne({ where: { role } })
        await this.service.update(copilot.id, { enabled: false })
    }

    /**
     * get model providers
     *
     * @returns
     */
    @ProviderManagement()
    @Get('providers')
    async getModelProviders(@Query('type') type: AiModelTypeEnum) {
        const providers = await this.queryBus.execute<ListModelProvidersQuery, IAiProviderEntity[]>(
            new ListModelProvidersQuery()
        )
        return providers.map((_) => new AiProviderDto(_, this.baseUrl))
    }

    @Get('membership-models')
    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.MEMBERSHIP_EDIT)
    async getMembershipModels(@Query('type') type: AiModelTypeEnum = AiModelTypeEnum.LLM) {
        if (!(await this.membershipService.isMembershipPlanEnabled())) {
            return []
        }

        return this.queryBus.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
            new FindCopilotModelsQuery(type, CopilotModelCatalogMode.MembershipManagement)
        )
    }

    @Get('management-models')
    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    async getManagementModels(@Query('type') type: AiModelTypeEnum) {
        return this.queryBus.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
            new FindCopilotModelsQuery(type, CopilotModelCatalogMode.Management)
        )
    }

    @Post('generate-prompt')
    async generatePrompt(@Body() body: { instruction: string; copilotModel: Partial<ICopilotModel> }) {
        return this.commandBus.execute(new GeneratePromptCommand(body.instruction, body.copilotModel))
    }

    /**
     * @deprecated use in CopilotProvider
     */
    @Get('provider/:name/model-parameter-rules')
    async getModelParameters(@Param('name') provider: string, @Query('model') model: string) {
        return this.queryBus.execute(new ModelParameterRulesQuery(provider, AiModelTypeEnum.LLM, model))
    }

    @ProviderManagement()
    @Put(':copilotId')
    async updateCopilot(@Param('copilotId') copilotId: string, @Body() entity: Partial<ICopilot>) {
        const connection = await this.service.findOne(copilotId)
        assertProviderEdit(connection)
        if (connection.visibility === 'private') {
            if (typeof entity.enabled !== 'boolean' || Object.keys(entity).some((key) => key !== 'enabled'))
                throw new ForbiddenException()
            return this.service.update(copilotId, { enabled: entity.enabled })
        }
        return this.service.update(copilotId, entity)
    }

    @Get(':copilotId')
    async getOne(@Param('copilotId') copilotId: string) {
        const copilot = await this.service.findOne(copilotId)
        return new CopilotDto(copilot, this.baseUrl)
    }

    // Statistics

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/daily-conversations')
    async getStatisticsDailyConversations(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('model') model: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(new StatisticsDailyConvQuery(start, end, undefined, { model, userId }))
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/daily-end-users')
    async getStatisticsDailyEndUsers(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('model') model: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(new StatisticsDailyEndUsersQuery(start, end, undefined, { model, userId }))
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/average-session-interactions')
    async getStatisticsAverageSessionInteractions(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('model') model: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(
            new StatisticsAverageSessionInteractionsQuery(start, end, undefined, { model, userId })
        )
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/daily-messages')
    async getStatisticsDailyMessages(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('model') model: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(
            new StatisticsDailyMessagesQuery(start, end, undefined, undefined, { model, userId })
        )
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/tokens-per-second')
    async getStatisticsTokensPerSecond(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('model') model: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(new StatisticsTokensPerSecondQuery(start, end, undefined, { model, userId }))
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/user-satisfaction-rate')
    async getStatisticsUserSatisfactionRate(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('model') model: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(
            new StatisticsUserSatisfactionRateQuery(start, end, undefined, { model, userId })
        )
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/token-costs')
    async getStatisticsTokenCost(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('model') model: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(new StatisticsTokenCostQuery(start, end, undefined, { model, userId }))
    }

    @UseGuards(PermissionGuard)
    @Permissions(AIPermissionsEnum.COPILOT_EDIT)
    @Get('statistics/models')
    async getStatisticsModels(
        @Query('start') start: string,
        @Query('end') end: string,
        @Query('userId') userId: string
    ) {
        return await this.queryBus.execute(new StatisticsModelsQuery(start, end, { userId }))
    }
    @Get(':id')
    override async findById(@Param('id', UUIDValidationPipe) id: string): Promise<Copilot> {
        return publicConnection(await this.service.findOne(id))
    }
}
