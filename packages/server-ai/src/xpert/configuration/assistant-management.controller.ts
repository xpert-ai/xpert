import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions, UUIDValidationPipe, ZodValidationPipe } from '@xpert-ai/server-core'
import { BadRequestException, Body, Controller, Get, Param, Post } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { t } from 'i18next'
import { XpertService } from '../xpert.service'
import { XpertArchiveCommand, XpertRestoreArchivedCommand } from '../commands/index'
import { assistantManagementInputSchema, AssistantManagementInput } from './assistant-management.schema'

@Controller()
@Permissions(AIPermissionsEnum.XPERT_EDIT)
export class AssistantManagementController {
    constructor(
        private readonly service: XpertService,
        private readonly commands: CommandBus
    ) {}

    @Get(':id/management')
    async get(@Param('id', UUIDValidationPipe) id: string) {
        await this.service.assertCanAuthorById(id)
        const assistant = await this.service.findOne(id)
        return { canManage: true, archived: assistant.active === false, name: assistant.title || assistant.name }
    }

    @Post(':id/archive')
    archive(
        @Param('id', UUIDValidationPipe) id: string,
        @Body(
            new ZodValidationPipe(
                assistantManagementInputSchema,
                () => new BadRequestException(t('server-ai:Error.AssistantArchiveInvalid'))
            )
        )
        _body: AssistantManagementInput
    ) {
        return this.commands.execute(new XpertArchiveCommand(id))
    }

    @Post(':id/restore-archived')
    restore(
        @Param('id', UUIDValidationPipe) id: string,
        @Body(
            new ZodValidationPipe(
                assistantManagementInputSchema,
                () => new BadRequestException(t('server-ai:Error.AssistantRestoreInvalid'))
            )
        )
        _body: AssistantManagementInput
    ) {
        return this.commands.execute(new XpertRestoreArchivedCommand(id))
    }
}
