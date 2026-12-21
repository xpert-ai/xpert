import { BadRequestException, Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common'
import { z } from 'zod/v3'
import { t } from 'i18next'
import {
    AIPermissionsEnum,
    projectSetupNewPreviewInputSchema,
    projectSetupPreviewInputSchema,
    projectSetupApplyInputSchema,
    projectSetupCreateInputSchema,
    type ProjectSetupNewPreviewInput,
    type ProjectSetupPreviewInput,
    type ProjectSetupApplyInput,
    type ProjectSetupCreateInput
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
const invalid = () => new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))
const projectId = new ZodValidationPipe(z.string().uuid(), invalid)
@Controller()
export class ProjectSetupController {
    constructor(private readonly setup: ProjectPipelineSetupService) {}
    @Post('pipeline-setup/preview')
    @UseGuards(XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    @HttpCode(200)
    preview(
        @Body(new ZodValidationPipe(projectSetupNewPreviewInputSchema, invalid)) input: ProjectSetupNewPreviewInput
    ) {
        return this.setup.preview(input)
    }
    @Post('pipeline-setup/create')
    @UseGuards(XpertProjectAuthGuard, XpertProjectFeatureGuard, XpertProjectPermissionGuard)
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_CREATE)
    create(@Body(new ZodValidationPipe(projectSetupCreateInputSchema, invalid)) input: ProjectSetupCreateInput) {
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
