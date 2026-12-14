import { BadRequestException, Body, Controller, Get, Post } from '@nestjs/common'
import { Permissions, ZodValidationPipe } from '@xpert-ai/server-core'
import { AIPermissionsEnum, pipelineTemplateFileInput, pipelineTemplateCopyInput } from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { t } from 'i18next'
import { PipelineTemplateManagement } from './template-management.service'
import { AgentPluginPublicationService } from '../publication/publication.service'
import { requireResourceAdmin } from '../packages/agent-plugin.service'
import {
    pipelineTemplateTargetSchema as target,
    pipelineTemplatePublishSchema as publish,
    pipelineTemplateValidateSchema as validate,
    pipelineTemplateReceiptSchema as receipt
} from './template-management.schema'

const invalid = () => new BadRequestException(t('server-ai:Error.ProjectPipelineConfigurationInvalid'))

@Controller('agent-plugins/pipelines')
@Permissions(AIPermissionsEnum.XPERT_EDIT)
export class PipelineTemplateManagementController {
    constructor(
        private readonly management: PipelineTemplateManagement,
        private readonly publications: AgentPluginPublicationService
    ) {}
    @Get() list() {
        return this.management.list()
    }
    @Get('projects') projects() {
        return this.management.projects()
    }
    @Post('file') file(
        @Body(new ZodValidationPipe(pipelineTemplateFileInput, invalid))
        input: z.output<typeof pipelineTemplateFileInput>
    ) {
        return this.management.file(input.reference, input.path)
    }
    @Post('copy') copy(
        @Body(new ZodValidationPipe(pipelineTemplateCopyInput, invalid))
        input: z.output<typeof pipelineTemplateCopyInput>
    ) {
        return this.management.copy({
            reference: input.reference,
            projectId: input.projectId,
            xpertId: input.xpertId,
            directory: input.directory
        })
    }
    private scope(input: z.output<typeof target>) {
        requireResourceAdmin()
        return { context: { projectId: input.projectId, actor: this.management.actor() }, xpertId: input.xpertId }
    }
    @Post('validate') validate(@Body(new ZodValidationPipe(validate, invalid)) input: z.output<typeof validate>) {
        return this.publications.validate(this.scope(input), input.directory)
    }
    @Post('publish') publish(@Body(new ZodValidationPipe(publish, invalid)) input: z.output<typeof publish>) {
        return this.publications.publish(this.scope(input), {
            directory: input.directory,
            requestId: input.requestId,
            expectedDigest: input.expectedDigest
        })
    }
    @Post('publication') publication(@Body(new ZodValidationPipe(receipt, invalid)) input: z.output<typeof receipt>) {
        return this.publications.status(this.scope(input), input.requestId)
    }
}
