import { BadRequestException, Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common'
import { z } from 'zod/v3'
import { t } from 'i18next'
import {
    AIPermissionsEnum,
    projectSetupPreviewInputSchema,
    projectSetupApplyInputSchema,
    type ProjectSetupPreviewInput,
    type ProjectSetupNewPreviewInput,
    type ProjectSetupCreateInput,
    type ProjectSetupApplyInput
} from '@xpert-ai/contracts'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import {
    ProjectPermission,
    XpertProjectAuthGuard,
    XpertProjectFeatureGuard,
    XpertProjectPermissionGuard,
    XpertProjectGuard
} from '../../guards'
import { ProjectPipelineSetupService } from './project-setup.service'
import { type CreationDetails, creationOptions, creationPreview, creationInput } from './setup-creation'
const invalid = () => new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))
const projectId = new ZodValidationPipe(z.string().uuid(), invalid)
@Controller()
export class ProjectSetupController {
    constructor(private readonly setup: ProjectPipelineSetupService) {}
    @Post('pipeline-setup/options')
    @UseGuards(XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    @HttpCode(200)
    options(
        @Body(new ZodValidationPipe(creationOptions, invalid)) input: Pick<ProjectSetupPreviewInput, 'projectType'>
    ) {
        return this.setup.options(input.projectType)
    }
    @Post('pipeline-setup/preview')
    @UseGuards(XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    @HttpCode(200)
    preview(
        @Body(new ZodValidationPipe(creationPreview, invalid)) input: ProjectSetupNewPreviewInput & CreationDetails
    ) {
        return this.setup.preview(input)
    }
    @Post('pipeline-setup/create')
    @UseGuards(XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    create(@Body(new ZodValidationPipe(creationInput, invalid)) input: ProjectSetupCreateInput & CreationDetails) {
        return this.setup.create(input)
    }
    @Post(':id/pipeline-setup/preview')
    @UseGuards(XpertProjectGuard)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @HttpCode(200)
    existing(
        @Param('id', projectId) id: string,
        @Body(new ZodValidationPipe(projectSetupPreviewInputSchema, invalid)) input: ProjectSetupPreviewInput
    ) {
        return this.setup.preview(input, id)
    }
    @Post(':id/pipeline-setup/apply')
    @UseGuards(XpertProjectGuard)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    @HttpCode(200)
    apply(
        @Param('id', projectId) id: string,
        @Body(new ZodValidationPipe(projectSetupApplyInputSchema, invalid)) input: ProjectSetupApplyInput
    ) {
        return this.setup.apply(id, input)
    }
}
