import { XpertProjectFeatureGuard } from '../xpert-project/guards/project-feature.guard'
import { allowedProjectActions } from './projects/project-runtime-actions'
import { loadRoleSnapshots } from '../copilot/llm-defaults'
import { AssistantOperations } from '../authorization/assistant-operations'
import { usesRuntimePresentation } from './runtime-presentation'
import { allowedRuntimeActions } from '../authorization/sandbox-service.policy'
import { AuthorizationService, Permissions } from '@xpert-ai/server-core'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Assistant } from '@langchain/langgraph-sdk'
import {
    IXpert,
    resolveRuntimeXpert,
    SecretTokenBindingType,
    TAssistantModelPreferenceInput
} from '@xpert-ai/contracts'
import {
    AllowClientSecretBindings,
    ResourceAction,
    ApiKeyOrClientSecretAuthGuard,
    Public,
    TransformInterceptor
} from '@xpert-ai/server-core'
import {
    BadRequestException,
    ForbiddenException,
    Body,
    Controller,
    Get,
    Inject,
    Logger,
    Param,
    Post,
    Put,
    Query,
    UseGuards,
    UseInterceptors
} from '@nestjs/common'
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { GetCopilotModelContextSizeQuery } from '../copilot-model/queries/index'
import { GetRuntimeCapabilitiesCommand } from '../xpert/runtime-capabilities/get-runtime-capabilities.command'
import { parseQueryBoolean } from '@xpert-ai/server-common'
import { isNil, omitBy, pick } from 'lodash-es'
import { t } from 'i18next'
import { AssistantModelSelectionService, PublishedXpertAccessService } from '../xpert'
import { applyAssistantScope } from './assistant-request-context'
import { appUserRuntimeAssistant } from '../xpert/dto/index'
import {
    getRuntimePrimaryAgentKey,
    RUNTIME_CAPABILITY_XPERT_RELATIONS
} from '../xpert/runtime-capabilities/runtime-capabilities.helpers'

const ASSISTANT_RELATIONS = RUNTIME_CAPABILITY_XPERT_RELATIONS

@ApiTags('AI/Assistants')
@ApiBearerAuth()
@Public()
@AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT)
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@UseInterceptors(TransformInterceptor)
@Permissions(AIPermissionsEnum.CHAT_VIEW)
@Controller('assistants')
export class AssistantsController {
    readonly #logger = new Logger(AssistantsController.name)

    constructor(
        private readonly publishedXpertAccessService: PublishedXpertAccessService,
        private readonly commandBus: CommandBus,
        private readonly assistantModelSelectionService: AssistantModelSelectionService,
        private readonly queryBus: QueryBus,
        @Inject(AuthorizationService) private readonly authorization: Pick<AuthorizationService, 'evaluateMany'>,
        @Inject(XpertProjectFeatureGuard) private readonly projectFeature: Pick<XpertProjectFeatureGuard, 'isEnabled'>
    ) {}

    @Post('search')
    async search(@Body() query: { limit: number; offset: number; graph_id?: string; metadata?: any }) {
        this.#logger.log(`Search Assistants: ${JSON.stringify(query)}`)
        const assistants = await this.publishedXpertAccessService.findAccessiblePublishedXperts({
            where: transformMetadata2Where(query.metadata),
            relations: ASSISTANT_RELATIONS,
            take: query.limit,
            skip: query.offset
        })
        return Promise.all(assistants.map((assistant) => this.buildAssistantResponse(assistant)))
    }

    @Post('count')
    async count(@Body() body: { graph_id?: string; metadata?: any }) {
        this.#logger.log(`Count Assistants: ${JSON.stringify(body)}`)
        const where = transformMetadata2Where(body?.metadata)
        if (body?.graph_id) {
            where['id'] = body.graph_id
        }
        return this.publishedXpertAccessService.countAccessiblePublishedXperts(where)
    }

    @Get(':id')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    async getOne(@Param('id') id: string) {
        const item = await this.publishedXpertAccessService.getAccessiblePublishedXpert(id, {
            relations: ASSISTANT_RELATIONS
        })
        return this.buildAssistantResponse(item)
    }

    private async buildAssistantResponse(xpert: IXpert): Promise<Assistant> {
        const role = xpert.options?.modelSelection?.defaultModelRole
        const model =
            xpert.agent?.copilotModel ??
            (role ? (await loadRoleSnapshots(this.queryBus, new Set([role])))[role] : xpert.copilotModel)
        const contextSize = model
            ? await this.queryBus.execute(new GetCopilotModelContextSizeQuery(xpert.tenantId, model))
            : undefined
        return transformAssistant(xpert, contextSize)
    }

    @Get(':id/runtime-capabilities')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    @ApiQuery({ name: 'isDraft', required: false, type: Boolean })
    @ApiQuery({ name: 'projectId', required: false, type: String })
    async getRuntimeCapabilities(
        @Param('id') id: string,
        @Query('isDraft') isDraft?: string | boolean | string[],
        @Query('projectId') projectId?: string
    ) {
        const sourceXpert = await this.publishedXpertAccessService.getAccessiblePublishedXpert(id, {
            relations: ASSISTANT_RELATIONS
        })
        if (usesRuntimePresentation() && parseQueryBoolean(isDraft)) {
            throw new ForbiddenException(t('server-ai:Error.ApplicationAuthoringDenied'))
        }
        const xpert = resolveRuntimeXpert(sourceXpert, parseQueryBoolean(isDraft))
        const capabilities = await this.commandBus.execute(new GetRuntimeCapabilitiesCommand(xpert, id, projectId))
        const [runtime, projects] = await Promise.all([
            allowedRuntimeActions(this.authorization, id),
            allowedProjectActions(id, this.projectFeature)
        ])
        return { ...capabilities, allowedActions: [...runtime, ...projects] }
    }

    @Get(':id/models')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.Read)
    async getModels(@Param('id') id: string) {
        const xpert = await this.publishedXpertAccessService.getAccessiblePublishedXpert(id, {
            relations: ASSISTANT_RELATIONS
        })
        applyAssistantScope(xpert)
        return this.assistantModelSelectionService.getModels(xpert)
    }

    @Put(':id/model-preference')
    @AllowClientSecretBindings(SecretTokenBindingType.ENTERPRISE_XPERT, SecretTokenBindingType.PUBLIC)
    @ResourceAction(AssistantOperations.SetModelPreference)
    async setModelPreference(@Param('id') id: string, @Body() input: TAssistantModelPreferenceInput) {
        if (!input || !Object.prototype.hasOwnProperty.call(input, 'model_id')) {
            throw new BadRequestException(
                t('server-ai:Error.AssistantModelPreferenceInputRequired', {
                    defaultValue: 'model_id is required and must be a model id or null.'
                })
            )
        }
        if (input.model_id !== null && typeof input.model_id !== 'string') {
            throw new BadRequestException(
                t('server-ai:Error.AssistantModelPreferenceInputInvalid', {
                    defaultValue: 'model_id must be a model id or null.'
                })
            )
        }
        const xpert = await this.publishedXpertAccessService.getAccessiblePublishedXpert(id, {
            relations: ASSISTANT_RELATIONS
        })
        applyAssistantScope(xpert)
        return this.assistantModelSelectionService.setPreference(xpert, input?.model_id ?? null)
    }
}

function transformAssistant(xpert: IXpert, contextSize: number | undefined): Assistant {
    const agentKey = getRuntimePrimaryAgentKey(xpert)
    const configurable = omitBy(
        {
            context_size: contextSize,
            agentKey
        },
        isNil
    )
    const config = omitBy(
        {
            ...(usesRuntimePresentation()
                ? { options: appUserRuntimeAssistant(xpert).options }
                : pick(xpert, 'agentConfig', 'options', 'summarize', 'features')),
            configurable: Object.keys(configurable).length ? configurable : undefined
        },
        isNil
    )

    return {
        assistant_id: xpert.id,
        graph_id: xpert.id,
        name: xpert.name,
        description: xpert.description,
        version: Number(xpert.version) || 0,
        created_at: xpert.createdAt.toISOString(),
        updated_at: xpert.updatedAt.toISOString(),
        config,
        metadata: omitBy(
            {
                workspaceId: xpert.workspaceId,
                avatar: xpert.avatar,
                slug: xpert.slug,
                type: xpert.type,
                title: xpert.title,
                tags: xpert.tags?.length ? xpert.tags : undefined,
                context_size: contextSize,
                agent_key: agentKey
            },
            isNil
        ),
        context: null
    } as Assistant
}

function transformMetadata2Where(metadata: Record<string, any> | undefined) {
    const where = {}
    if (metadata?.slug) {
        where['slug'] = metadata.slug
    }
    if (metadata?.workspaceId) {
        where['workspaceId'] = metadata.workspaceId
    }
    if (metadata?.type) {
        where['type'] = metadata.type
    }
    if (!isNil(metadata?.latest)) {
        where['latest'] = metadata.latest
    }
    if (!isNil(metadata?.version)) {
        where['version'] = metadata.version
    }
    return where
}
