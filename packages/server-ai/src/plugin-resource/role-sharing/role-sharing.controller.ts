import { Body, Controller, Get, Post, Query, UseInterceptors } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { Permissions, TransformInterceptor, ZodValidationPipe } from '@xpert-ai/server-core'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { PluginApplicationService } from '../application/plugin-application.service'
import { invalidApplicationInitializeRequest } from '../application-toolsets/application-initialize.schema'
import { ApplicationRoleSharingService } from './role-sharing.service'
import {
    initializeWithSharing,
    recipientSearchQuery,
    roleSharingQuery,
    type RecipientSearch,
    type RoleSharingQuery,
    type SetupWithSharing
} from './role-sharing.schema'

@ApiTags('PluginApplications')
@ApiBearerAuth()
@UseInterceptors(TransformInterceptor)
@Controller('plugin-applications')
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class ApplicationRoleSharingController {
    constructor(
        private readonly applications: PluginApplicationService,
        private readonly sharing: ApplicationRoleSharingService
    ) {}

    @Get('role-sharing')
    async form(
        @Query(new ZodValidationPipe(roleSharingQuery, invalidApplicationInitializeRequest)) query: RoleSharingQuery
    ) {
        return this.sharing.form(await this.applications.resolveSharingApplication(query))
    }

    @Get('role-sharing/users')
    async users(
        @Query(new ZodValidationPipe(recipientSearchQuery, invalidApplicationInitializeRequest)) query: RecipientSearch
    ) {
        await this.applications.resolveSharingApplication(query)
        return this.sharing.candidates(query, false)
    }

    @Get('role-sharing/groups')
    async groups(
        @Query(new ZodValidationPipe(recipientSearchQuery, invalidApplicationInitializeRequest)) query: RecipientSearch
    ) {
        await this.applications.resolveSharingApplication(query)
        return this.sharing.candidates(query, true)
    }

    @Post('initialize-with-sharing')
    async initialize(
        @Body(new ZodValidationPipe(initializeWithSharing, invalidApplicationInitializeRequest)) body: SetupWithSharing
    ) {
        return this.applications.initialize(body.initialization, {}, body.sharing)
    }
}
