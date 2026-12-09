import { BadRequestException, Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { ZodValidationPipe } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { ProjectPermission, XpertProjectFeatureGuard, XpertProjectPermissionGuard } from '../guards'
import { ProjectDefaultAssistantService } from './default-assistant.service'

const projectIdPipe = new ZodValidationPipe(
    z.string().uuid(),
    () =>
        new BadRequestException(
            t('server-ai:Error.DesktopProjectResourceIdInvalid', { defaultValue: 'Invalid resource ID' })
        )
)
const selectionPipe = new ZodValidationPipe(
    z.object({ assistantId: z.string().uuid() }).strict(),
    () =>
        new BadRequestException(
            t('server-ai:Error.ProjectXpertSelectionRequired', { defaultValue: 'A Project Xpert is required' })
        )
)

@Controller(':id/default-assistant')
@UseGuards(XpertProjectFeatureGuard, XpertProjectPermissionGuard)
export class ProjectDefaultAssistantController {
    constructor(private readonly assistants: ProjectDefaultAssistantService) {}

    @Get()
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
    get(@Param('id', projectIdPipe) projectId: string) {
        return this.assistants.get(projectId)
    }

    @Put()
    @ProjectPermission(AIPermissionsEnum.XPERT_PROJECT_MANAGE)
    set(@Param('id', projectIdPipe) projectId: string, @Body(selectionPipe) input: { assistantId: string }) {
        return this.assistants.set(projectId, input.assistantId)
    }
}
