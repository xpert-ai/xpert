import { t } from 'i18next'
import {
    ServiceUnavailableException,
    Body,
    Controller,
    Get,
    Post,
    Put,
    Query,
    UseGuards,
    UseInterceptors
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    getPluginApplicationScopes,
    AIPermissionsEnum,
    type SetupApplicationPluginReadiness,
    type SetupApplicationCatalogItem
} from '@xpert-ai/contracts'
import {
    Permissions,
    TransformInterceptor,
    ZodValidationPipe,
    ListSetupApplicationsQuery,
    GetApplicationPluginReadinessQuery,
    EnsureSetupApplicationPluginCommand
} from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { PluginApplicationService } from '../application/plugin-application.service'
import { ApplicationNotificationsService } from '../application-setup/application-notifications.service'
import { OrganizationSettingsService } from '../application-setup/organization-settings.service'
import { invalidApplicationInitializeRequest } from '../application-toolsets/application-initialize.schema'
import { SetupApplicationsGuard, SetupApplicationsScopeService } from './setup-applications-scope.service'
import {
    setupApplicationBindToolset,
    setupApplicationDetailQuery,
    setupApplicationInitialize,
    setupApplicationNotifications,
    setupApplicationPrepare,
    setupApplicationSettings,
    setupApplicationsQuery
} from './setup-applications.schema'

@Controller('system/setup/apps/context')
@UseInterceptors(TransformInterceptor)
export class SetupApplicationsContextController {
    constructor(private readonly scope: SetupApplicationsScopeService) {}
    @Get()
    context() {
        return this.scope.context()
    }
}

/** Setup fixes ownership while retaining the normal application's validation and lifecycle. */
@Controller('system/setup/apps')
@UseGuards(SetupApplicationsGuard)
@UseInterceptors(TransformInterceptor)
@Permissions(AIPermissionsEnum.APPLICATION_INSTALL)
export class SetupApplicationsController {
    constructor(
        private readonly applications: PluginApplicationService,
        private readonly settings: OrganizationSettingsService,
        private readonly notifications: ApplicationNotificationsService,
        private readonly queries: QueryBus,
        private readonly commands: CommandBus
    ) {}

    @Get('catalog')
    async catalog(
        @Query(new ZodValidationPipe(setupApplicationsQuery, invalidApplicationInitializeRequest))
        _query: z.output<typeof setupApplicationsQuery>
    ) {
        const available = (await this.applications.getCatalog('organization')).filter(({ application }) =>
            getPluginApplicationScopes(application.config.scope).includes('organization')
        )
        const items: SetupApplicationCatalogItem[] = available.map((item) => ({
            id: item.application.id,
            pluginName: item.application.pluginName,
            appName: item.application.appName,
            displayName: item.application.displayName,
            description: item.application.description,
            icon: item.application.icon,
            availability: 'available',
            application: item
        }))
        for (const item of items) {
            try {
                const state = await this.pluginReadiness(item.pluginName, item.appName)
                if (!state.ready) {
                    item.dependenciesMissing =
                        !state.plugins.length || state.plugins.some((plugin) => !plugin.installed)
                    item.availability = item.dependenciesMissing ? 'installable' : 'activating'
                }
            } catch (error) {
                item.availability = 'unavailable'
                item.errorMessage = error instanceof Error ? error.message : 'Plugin dependencies unavailable'
            }
        }
        return [...items, ...(await this.queries.execute(new ListSetupApplicationsQuery(items.map((item) => item.id))))]
    }

    private pluginReadiness(pluginName: string, appName: string): Promise<SetupApplicationPluginReadiness> {
        return this.queries.execute(new GetApplicationPluginReadinessQuery(pluginName, appName))
    }

    private async assertPluginsReady(pluginName: string, appName: string) {
        if (!(await this.pluginReadiness(pluginName, appName)).ready) {
            throw new ServiceUnavailableException({
                errorCode: 'APPLICATION_PLUGINS_ACTIVATING',
                message: t('server-ai:Error.ApplicationPluginPending')
            })
        }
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
        await this.assertPluginsReady(query.pluginName, query.appName)
        const detail = await this.applications.getDetail(query.pluginName, query.appName, 'organization')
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
        await this.assertPluginsReady(input.pluginName, input.appName)
        return this.applications.initialize(input)
    }

    @Post('prepare')
    prepare(
        @Body(new ZodValidationPipe(setupApplicationPrepare, invalidApplicationInitializeRequest))
        input: z.output<typeof setupApplicationPrepare>
    ) {
        return this.applications.prepare(input)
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
