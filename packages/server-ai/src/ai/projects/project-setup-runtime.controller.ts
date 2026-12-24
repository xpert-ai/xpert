import { InteractiveProjectAuthGuard } from './interactive-project-auth.guard'
import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common'
import { z } from 'zod/v3'
import { t } from 'i18next'
import {
    AIPermissionsEnum,
    SecretTokenBindingType,
    projectSetupNewPreviewInputSchema,
    projectSetupPreviewInputSchema,
    projectSetupCreateInputSchema,
    projectSetupApplyInputSchema,
    type ProjectSetupNewPreviewInput,
    type ProjectSetupPreviewInput,
    type ProjectSetupCreateInput,
    type ProjectSetupApplyInput
} from '@xpert-ai/contracts'
import { AllowClientSecretBindings, Public, ZodValidationPipe } from '@xpert-ai/server-core'
import { XpertProjectTypeService } from '../../xpert-project/services/project-type.service'
import { ProjectPipelineSetupService } from '../../xpert-project/pipeline/setup/project-setup.service'
import { ProjectPipelineCatalogService } from '../../xpert-project/pipeline/configuration/pipeline-catalog.service'
import { pipelineCatalogQuery } from '../../xpert-project/pipeline/configuration/pipeline-bindings.service'
import { setupActor } from '../../xpert-project/pipeline/setup/setup-preview.service'

import { InteractiveProjectAccess } from './interactive-project-access'
import { ManualProjectService } from './manual-project.service'
import { creationTeamQuery, type CreationTeamQuery } from './manual-project.schema'

const invalidCreation = () => new BadRequestException(t('server-ai:Error.ProjectXpertSelectionRequired'))
const invalid = () => new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))
const uuid = new ZodValidationPipe(z.string().uuid(), invalid)
const { XPERT_PROJECT_CREATE, XPERT_PROJECT_MANAGE, XPERT_PROJECT_VIEW } = AIPermissionsEnum

/** Only interactive setup and explicit manual creation are forwarded. The Project module retains its normal human authorization boundary. */
@Public()
@AllowClientSecretBindings(SecretTokenBindingType.USER_XPERT)
@UseGuards(InteractiveProjectAuthGuard)
@Controller('projects')
export class ProjectSetupRuntimeController {
    constructor(
        private readonly access: InteractiveProjectAccess,
        private readonly types: XpertProjectTypeService,
        private readonly manual: ManualProjectService,
        private readonly setup: ProjectPipelineSetupService,
        private readonly catalog: ProjectPipelineCatalogService
    ) {}

    @Get('assistants')
    creationTeam(@Query(new ZodValidationPipe(creationTeamQuery, invalidCreation)) query: CreationTeamQuery) {
        return this.access.forward(XPERT_PROJECT_CREATE, query.xpertId, { manualCreation: true }, (_, source) =>
            this.manual.team(query, source)
        )
    }

    @Get('types')
    listTypes(
        @Query('xpertId', new ZodValidationPipe(z.string().uuid().optional(), invalid)) id?: string,
        @Query('purpose', new ZodValidationPipe(z.literal('creation').optional(), invalidCreation)) purpose?: 'creation'
    ) {
        if (purpose === 'creation') {
            if (!id) throw invalidCreation()
            return this.access.forward(XPERT_PROJECT_CREATE, id, { manualCreation: true }, () => this.types.list(id))
        }
        return this.access.forward(XPERT_PROJECT_VIEW, id, undefined, (entry) => this.types.list(entry))
    }

    @Post('pipeline-setup/preview')
    @HttpCode(200)
    preview(
        @Body(new ZodValidationPipe(projectSetupNewPreviewInputSchema, invalid)) input: ProjectSetupNewPreviewInput
    ) {
        return this.access.forward(XPERT_PROJECT_CREATE, input.entryXpertId, undefined, () => this.setup.preview(input))
    }

    @Post('pipeline-setup/create')
    create(@Body(new ZodValidationPipe(projectSetupCreateInputSchema, invalid)) input: ProjectSetupCreateInput) {
        return this.access.forward(XPERT_PROJECT_CREATE, input.entryXpertId, undefined, () => this.setup.create(input))
    }

    @Post(':id/pipeline-setup/preview')
    @HttpCode(200)
    existing(
        @Param('id', uuid) id: string,
        @Body(new ZodValidationPipe(projectSetupPreviewInputSchema, invalid)) input: ProjectSetupPreviewInput
    ) {
        return this.access.forward(XPERT_PROJECT_MANAGE, input.entryXpertId, id, (entryXpertId) =>
            this.setup.preview({ ...input, entryXpertId }, id)
        )
    }

    @Post(':id/pipeline-setup/apply')
    @HttpCode(200)
    apply(
        @Param('id', uuid) id: string,
        @Body(new ZodValidationPipe(projectSetupApplyInputSchema, invalid)) input: ProjectSetupApplyInput
    ) {
        return this.access.forward(XPERT_PROJECT_MANAGE, input.entryXpertId, id, () => this.setup.apply(id, input))
    }

    @Get(':id/pipelines/configurations/:bindingId')
    binding(
        @Param('id', uuid) id: string,
        @Param('bindingId', uuid) bindingId: string,
        @Query(new ZodValidationPipe(pipelineCatalogQuery, invalid)) input: z.output<typeof pipelineCatalogQuery>
    ) {
        return this.access.forward(XPERT_PROJECT_MANAGE, undefined, id, () =>
            this.catalog.binding({ projectId: id, actor: setupActor() }, bindingId, input)
        )
    }
}
