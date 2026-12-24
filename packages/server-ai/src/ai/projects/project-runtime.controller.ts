import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    Param,
    Post,
    Query,
    UseGuards
} from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AllowClientSecretBindings,
    Public,
    ResourceAction,
    ResourceEndpointPermission,
    ZodValidationPipe
} from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { t } from 'i18next'
import { AssistantOperations } from '../../authorization/assistant-operations'
import { ProjectPermission, XpertProjectGuard } from '../../xpert-project/guards'
import {
    ProjectApplicationService,
    type CreateProjectInput,
    type ProjectDirectoryQuery
} from '../../xpert-project/services/project-application.service'
import { XpertProjectTypeService } from '../../xpert-project/services/project-type.service'
import { creationScope, manualProjectSchema } from './manual-project.schema'
import { ManualProjectService } from './manual-project.service'
import { InteractiveProjectAccess } from './interactive-project-access'
import { InteractiveProjectAuthGuard, InteractiveProjectPermissionGuard } from './interactive-project-auth.guard'

const invalidCreation = () => new BadRequestException(t('server-ai:Error.ProjectXpertSelectionRequired'))
const manualBody = new ZodValidationPipe(manualProjectSchema, invalidCreation)
const scopeQuery = z.union([creationScope, z.object({}).strict()])
const invalid = () => new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))

/** Keep project-directory and file operations on their original principal, including public directory reads. */
@Public()
@AllowClientSecretBindings(SecretTokenBindingType.USER_XPERT)
@UseGuards(InteractiveProjectAuthGuard, InteractiveProjectPermissionGuard)
@ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
@Controller('projects')
export class ProjectRuntimeController {
    constructor(
        private readonly access: InteractiveProjectAccess,
        private readonly manual: ManualProjectService,
        private readonly projectApplication: ProjectApplicationService,
        private readonly types: XpertProjectTypeService
    ) {}

    @AllowClientSecretBindings(SecretTokenBindingType.PUBLIC, SecretTokenBindingType.USER_XPERT)
    @ResourceEndpointPermission(AIPermissionsEnum.CHAT_VIEW)
    @ResourceAction(AssistantOperations.ReadProjectDirectory)
    @Get('available')
    available(@Query() query: ProjectDirectoryQuery) {
        return this.projectApplication.available(query)
    }

    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    @Post()
    async create(
        @Body() input: CreateProjectInput,
        @Query(new ZodValidationPipe(scopeQuery, invalidCreation)) scope: z.output<typeof scopeQuery>
    ) {
        if ('entryXpertId' in scope) {
            const { entryXpertId: xpertId, viewKey } = scope
            const body = await manualBody.transform(input)
            return this.access.forward(
                AIPermissionsEnum.XPERT_PROJECT_CREATE,
                xpertId,
                { manualCreation: true },
                (_, source) => this.manual.create(body, { xpertId, viewKey }, source)
            )
        }

        const principal = RequestContext.currentApiPrincipal()
        if (principal?.grantSource && principal.grantSource.kind !== 'assistant') throw new ForbiddenException()
        return this.projectApplication.create(input)
    }

    @Get('type-entry')
    entry(
        @Query('applicationKey') applicationKey: string,
        @Query('projectTypeKey') projectTypeKey: string,
        @Query('projectId') projectId?: string,
        @Query('xpertId') xpertId?: string,
        @Query('pipelineNodeId', new ZodValidationPipe(z.string().uuid().optional(), invalid)) pipelineNodeId?: string
    ) {
        return this.types.entry({ applicationKey, projectTypeKey }, { projectId, xpertId, pipelineNodeId })
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id/files')
    files(@Param('id') id: string, @Query('deepth') deepth: number, @Query('path') path: string) {
        return this.projectApplication.files(id, deepth, path)
    }

    @UseGuards(XpertProjectGuard)
    @Get(':id')
    get(@Param('id') id: string) {
        return this.projectApplication.get(id)
    }
}
