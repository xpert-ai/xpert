import { applicationNotificationSettingsSchema, type ApplicationNotificationSettings } from '@xpert-ai/contracts'
import { ApplicationNotificationsService } from '../application-setup/application-notifications.service'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions } from '@xpert-ai/server-core'
import { applicationUpdateSchema, ApplicationUpdateInput } from '../application-update/application-update.schema'
import {
    applicationDetailQuerySchema,
    applicationScopeQuerySchema,
    ApplicationDetailQuery,
    ApplicationScopeQuery
} from './application-scope.schema'
import { TransformInterceptor, ZodValidationPipe } from '@xpert-ai/server-core'
import { OrganizationSettingsService } from '../application-setup/organization-settings.service'
import { saveOrganizationSettingsSchema } from '../application-setup/organization-settings.schema'
import type { OrganizationApplicationSettings } from '@xpert-ai/contracts'
import { Body, Controller, Put, Get, Post, Query, UseInterceptors } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { PluginApplicationService } from './plugin-application.service'
import {
    applicationInitializeSchema,
    ApplicationInitializeInput,
    invalidApplicationInitializeRequest
} from '../application-toolsets/application-initialize.schema'
import {
    applicationSetupSchema,
    applicationBindToolsetSchema,
    applicationBindConnectorSchema,
    ApplicationSetupInput,
    ApplicationBindToolsetInput,
    ApplicationBindConnectorInput
} from '../application-setup/application-setup.schema'

/** HTTP boundary for trusted plugin application discovery and initialization. */
@ApiTags('PluginApplications')
@ApiBearerAuth()
@UseInterceptors(TransformInterceptor)
@Controller('plugin-applications')
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class PluginApplicationController {
    constructor(
        private readonly applications: PluginApplicationService,
        private readonly organizationSettings: OrganizationSettingsService,
        private readonly notificationSettings: ApplicationNotificationsService
    ) {}

    @Get('notification-settings')
    async notifications(
        @Query(new ZodValidationPipe(applicationDetailQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationDetailQuery
    ) {
        return this.notificationSettings.form(
            await this.applications.getDefinition(query.pluginName, query.appName, query.installationScope)
        )
    }

    @Put('notification-settings')
    async saveNotifications(
        @Body(
            new ZodValidationPipe(
                applicationSetupSchema
                    .innerType()
                    .extend({ notifications: applicationNotificationSettingsSchema })
                    .strict(),
                invalidApplicationInitializeRequest
            )
        )
        input: ApplicationSetupInput & { notifications: ApplicationNotificationSettings }
    ) {
        return this.notificationSettings.save(
            await this.applications.getDefinition(input.pluginName, input.appName, input.installationScope),
            input.notifications
        )
    }

    @Get('organization-settings')
    async settings(
        @Query(new ZodValidationPipe(applicationDetailQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationDetailQuery
    ) {
        return this.organizationSettings.form(
            await this.applications.getDefinition(
                query.pluginName,
                query.appName,
                query.installationScope ?? 'organization'
            )
        )
    }

    @Put('organization-settings')
    async completeSettings(
        @Body(new ZodValidationPipe(saveOrganizationSettingsSchema, invalidApplicationInitializeRequest))
        input: ApplicationSetupInput & { organizationSettings: OrganizationApplicationSettings }
    ) {
        return this.organizationSettings.complete(
            await this.applications.getDefinition(
                input.pluginName,
                input.appName,
                input.installationScope ?? 'organization'
            ),
            input.organizationSettings,
            (row) => this.applications.existingResourcesHealthy(row)
        )
    }

    @Get('status')
    getStatuses(
        @Query(new ZodValidationPipe(applicationScopeQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationScopeQuery
    ) {
        return this.applications.getStatuses(query.installationScope)
    }

    @Get('catalog')
    getCatalog(
        @Query(new ZodValidationPipe(applicationScopeQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationScopeQuery
    ) {
        return this.applications.getCatalog(query.installationScope)
    }

    @Get('catalog/team-entry')
    @Permissions(AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.CHAT_VIEW)
    async teamEntry(
        @Query(new ZodValidationPipe(applicationDetailQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationDetailQuery
    ) {
        const { status } = await this.applications.installedTeam(query)
        return { installed: ['ready', 'degraded'].includes(status.status) }
    }

    @Get('catalog/cards')
    @Permissions(AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.CHAT_VIEW)
    getCards() {
        return this.applications.getCards()
    }

    @Get('catalog/images')
    @Permissions(AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.CHAT_VIEW)
    getCardImages(
        @Query(new ZodValidationPipe(applicationDetailQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationDetailQuery
    ) {
        return this.applications.getCardImages(query.pluginName, query.appName)
    }

    @Get('detail')
    getDetail(
        @Query(new ZodValidationPipe(applicationDetailQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationDetailQuery
    ) {
        return this.applications.getDetail(query.pluginName, query.appName, query.installationScope)
    }

    @Post('update')
    update(
        @Body(new ZodValidationPipe(applicationUpdateSchema, invalidApplicationInitializeRequest))
        body: ApplicationUpdateInput
    ) {
        return this.applications.updateApplication(body)
    }

    @Get('update')
    updateProgress(
        @Query(new ZodValidationPipe(applicationDetailQuerySchema, invalidApplicationInitializeRequest))
        query: ApplicationDetailQuery
    ) {
        return this.applications.updateProgress(query)
    }

    @Post('initialize')
    initialize(
        @Body(new ZodValidationPipe(applicationInitializeSchema, invalidApplicationInitializeRequest))
        body: ApplicationInitializeInput
    ) {
        return this.applications.initialize(body)
    }

    @Post('prepare')
    prepare(
        @Body(new ZodValidationPipe(applicationSetupSchema, invalidApplicationInitializeRequest))
        body: ApplicationSetupInput
    ) {
        return this.applications.prepare(body)
    }

    @Post('bind-toolset')
    bindToolset(
        @Body(new ZodValidationPipe(applicationBindToolsetSchema, invalidApplicationInitializeRequest))
        body: ApplicationBindToolsetInput
    ) {
        return this.applications.bindToolset(body)
    }

    @Post('bind-connector')
    bindConnector(
        @Body(new ZodValidationPipe(applicationBindConnectorSchema, invalidApplicationInitializeRequest))
        body: ApplicationBindConnectorInput
    ) {
        return this.applications.bindConnector(body)
    }

    @Post('discard-configuration')
    discard(
        @Body(new ZodValidationPipe(applicationSetupSchema, invalidApplicationInitializeRequest))
        body: ApplicationSetupInput
    ) {
        return this.applications.discardConfiguration(body)
    }
}
