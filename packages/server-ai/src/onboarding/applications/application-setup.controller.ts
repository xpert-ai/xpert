import { Injectable, Body, Get, Post, Put, Query } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { getPluginApplicationScopes } from '@xpert-ai/contracts'
import { ZodValidationPipe, EnsureSetupApplicationPluginCommand } from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { ApplicationReadOptions } from '../../plugin-resource/application/application-install-options'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'
import { ApplicationNotificationsService } from '../../plugin-resource/application-setup/application-notifications.service'
import { OrganizationSettingsService } from '../../plugin-resource/application-setup/organization-settings.service'
import { invalidApplicationInitializeRequest } from '../../plugin-resource/application-toolsets/application-initialize.schema'
import { OnboardingApplicationCatalogService } from './onboarding-application-catalog.service'
import {
    setupApplicationBindConnector,
    setupApplicationBindToolset,
    setupApplicationDetailQuery,
    setupApplicationInitialize,
    setupApplicationNotifications,
    setupApplicationPrepare,
    setupApplicationSettings,
    setupApplicationsQuery
} from './application-setup.schema'

@Injectable()
export abstract class ApplicationSetupController {
    protected readonly readOptions: ApplicationReadOptions = {}

    constructor(
        protected readonly applications: PluginApplicationService,
        private readonly settings: OrganizationSettingsService,
        private readonly notifications: ApplicationNotificationsService,
        private readonly catalogService: OnboardingApplicationCatalogService,
        private readonly commands: CommandBus
    ) {}

    @Get('catalog')
    catalog(
        @Query(new ZodValidationPipe(setupApplicationsQuery, invalidApplicationInitializeRequest))
        _query: z.output<typeof setupApplicationsQuery>
    ) {
        return this.catalogService.catalog(this.readOptions)
    }

    @Post('ensure-plugin')
    ensurePlugin(
        @Body(new ZodValidationPipe(setupApplicationDetailQuery, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationDetailQuery>
    ) {
        return this.commands.execute(new EnsureSetupApplicationPluginCommand(input.pluginName, input.appName))
    }

    @Get('detail')
    async detail(
        @Query(new ZodValidationPipe(setupApplicationDetailQuery, invalidApplicationInitializeRequest))
        query: z.output<typeof setupApplicationDetailQuery>
    ) {
        await this.catalogService.assertPluginsReady(query.pluginName, query.appName)
        const detail = await this.applications.getDetail(
            query.pluginName,
            query.appName,
            'organization',
            this.readOptions
        )
        if (!getPluginApplicationScopes(detail.application.config.scope).includes('organization')) {
            throw invalidApplicationInitializeRequest()
        }
        return { ...detail, canUpdate: false }
    }

    @Post('initialize')
    async initialize(
        @Body(new ZodValidationPipe(setupApplicationInitialize, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationInitialize>
    ) {
        await this.catalogService.assertPluginsReady(input.pluginName, input.appName)
        return this.applications.initialize(input)
    }

    @Post('prepare')
    prepare(
        @Body(new ZodValidationPipe(setupApplicationPrepare, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationPrepare>
    ) {
        return this.applications.prepare(input)
    }

    @Post('bind-connector')
    bindConnector(
        @Body(new ZodValidationPipe(setupApplicationBindConnector, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationBindConnector>
    ) {
        return this.applications.bindConnector(input)
    }

    @Post('bind-toolset')
    bindToolset(
        @Body(new ZodValidationPipe(setupApplicationBindToolset, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationBindToolset>
    ) {
        return this.applications.bindToolset(input)
    }

    @Post('discard-configuration')
    discard(
        @Body(new ZodValidationPipe(setupApplicationPrepare, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationPrepare>
    ) {
        return this.applications.discardConfiguration(input)
    }

    @Get('organization-settings')
    async organizationSettings(
        @Query(new ZodValidationPipe(setupApplicationDetailQuery, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationDetailQuery>
    ) {
        return this.settings.form(await this.definition(input.pluginName, input.appName))
    }

    @Put('organization-settings')
    async saveSettings(
        @Body(new ZodValidationPipe(setupApplicationSettings, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationSettings>
    ) {
        return this.settings.complete(
            await this.definition(input.pluginName, input.appName),
            input.organizationSettings,
            (row) => this.applications.existingResourcesHealthy(row)
        )
    }

    @Get('notification-settings')
    async notificationSettings(
        @Query(new ZodValidationPipe(setupApplicationDetailQuery, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationDetailQuery>
    ) {
        return this.notifications.form(await this.definition(input.pluginName, input.appName))
    }

    @Put('notification-settings')
    async saveNotifications(
        @Body(new ZodValidationPipe(setupApplicationNotifications, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationNotifications>
    ) {
        return this.notifications.save(await this.definition(input.pluginName, input.appName), input.notifications)
    }

    private async definition(pluginName: string, appName: string) {
        const application = await this.applications.getDefinition(pluginName, appName, 'organization')
        if (!getPluginApplicationScopes(application.config.scope).includes('organization')) {
            throw invalidApplicationInitializeRequest()
        }
        return application
    }
}
