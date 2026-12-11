import { Permissions } from '@xpert-ai/server-core'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { t } from 'i18next'
import { appUserRuntimeAssistant } from '../xpert/dto/runtime-dto'
import {
    AssistantBindingScope,
    AssistantCode,
    IAssistantBindingUserPreferenceUpsertInput,
    IAssistantBindingUpsertInput
} from '@xpert-ai/contracts'
import { TransformInterceptor } from '@xpert-ai/server-core'
import { Body, Controller, Delete, Get, Param, Post, Query, UseInterceptors } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AssistantBindingService } from './assistant-binding.service'
import { AssistantBindingXpertDTO } from './dto/assistant-binding-xpert.dto'

@ApiTags('AssistantBinding')
@ApiBearerAuth()
@UseInterceptors(TransformInterceptor)
@Controller()
@Permissions(AIPermissionsEnum.XPERT_EDIT)
export class AssistantBindingController {
    constructor(private readonly service: AssistantBindingService) {}

    // Keep the entity instance intact so serialization still excludes bootstrap state.
    private requestedCode<T extends { code: AssistantCode }>(binding: T | null, requested: AssistantCode): T | null {
        if (binding && requested === AssistantCode.CLAWXPERT && binding.code === AssistantCode.BOSI)
            binding.code = requested
        return binding
    }

    private assertPersonalOrAuthoringScope(scope: AssistantBindingScope) {
        if (scope !== AssistantBindingScope.USER && !RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT))
            throw new ForbiddenException(t('server-ai:Error.ApplicationAuthoringDenied'))
    }

    @Get()
    async getScopedBindings(@Query('scope') scope: AssistantBindingScope = AssistantBindingScope.ORGANIZATION) {
        return this.service.getScopedBindings(scope)
    }

    @Get('workspace/availability')
    @Permissions(AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_VIEW, AIPermissionsEnum.XPERT_EDIT)
    async getWorkspaceAvailability(): Promise<{ available: boolean }> {
        const binding = await this.service.getEffectiveBinding(AssistantCode.XPERT_SHARED)
        return { available: !!(binding.enabled && binding.assistantId) }
    }

    @Get('effective/:code')
    async getEffectiveBinding(@Param('code') code: AssistantCode) {
        return this.requestedCode(await this.service.getEffectiveBinding(code), code)
    }

    @Get('xperts')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async getAvailableXperts(
        @Query('scope') scope: AssistantBindingScope = AssistantBindingScope.ORGANIZATION,
        @Query('code') code: AssistantCode
    ) {
        const appUser = !RequestContext.hasPermission(AIPermissionsEnum.XPERT_VIEW)
        if (appUser && scope !== AssistantBindingScope.USER)
            throw new ForbiddenException(t('server-ai:Error.ApplicationAuthoringDenied'))
        const assistants = await this.service.getAvailableXperts(scope, code)
        return appUser
            ? assistants.map(appUserRuntimeAssistant)
            : assistants.map((assistant) => new AssistantBindingXpertDTO(assistant))
    }

    @Get('xperts/resolve/:identifier')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    async resolveAvailableXpert(@Param('identifier') identifier: string) {
        const assistant = await this.service.resolveAvailableXpert(identifier)
        if (!assistant) return null
        return RequestContext.hasPermission(AIPermissionsEnum.XPERT_VIEW)
            ? new AssistantBindingXpertDTO(assistant)
            : appUserRuntimeAssistant(assistant)
    }

    @Get(':code/preference')
    @Permissions(AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT)
    async getBindingPreference(
        @Param('code') code: AssistantCode,
        @Query('scope') scope: AssistantBindingScope = AssistantBindingScope.USER
    ) {
        return this.service.getBindingPreference(code, scope)
    }

    @Get(':code')
    @Permissions(AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT)
    async getBinding(
        @Param('code') code: AssistantCode,
        @Query('scope') scope: AssistantBindingScope = AssistantBindingScope.ORGANIZATION
    ) {
        this.assertPersonalOrAuthoringScope(scope)
        return this.requestedCode(await this.service.getBinding(code, scope), code)
    }

    @Post()
    @Permissions(AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT)
    async upsertBinding(@Body() input: IAssistantBindingUpsertInput) {
        this.assertPersonalOrAuthoringScope(input.scope)
        return this.requestedCode(await this.service.upsertBinding(input), input.code)
    }

    @Post(':code/preference')
    @Permissions(AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT)
    async upsertBindingPreference(
        @Param('code') code: AssistantCode,
        @Body() input: IAssistantBindingUserPreferenceUpsertInput
    ) {
        return this.service.upsertBindingPreference(code, input)
    }

    @Delete(':code')
    @Permissions(AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT)
    async deleteBinding(
        @Param('code') code: AssistantCode,
        @Query('scope') scope: AssistantBindingScope = AssistantBindingScope.ORGANIZATION
    ) {
        this.assertPersonalOrAuthoringScope(scope)
        return this.service.deleteBinding(code, scope)
    }
}
