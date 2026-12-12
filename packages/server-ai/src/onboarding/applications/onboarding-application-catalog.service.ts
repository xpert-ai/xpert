import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import {
    getPluginApplicationScopes,
    SetupApplicationCatalogItem,
    SetupApplicationPluginReadiness
} from '@xpert-ai/contracts'
import { ListSetupApplicationsQuery, GetApplicationPluginReadinessQuery } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'

@Injectable()
export class OnboardingApplicationCatalogService {
    constructor(
        private readonly applications: PluginApplicationService,
        private readonly queries: QueryBus
    ) {}

    async catalog(): Promise<SetupApplicationCatalogItem[]> {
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

    async assertPluginsReady(pluginName: string, appName: string) {
        if (!(await this.pluginReadiness(pluginName, appName)).ready) {
            throw new ServiceUnavailableException({
                errorCode: 'APPLICATION_PLUGINS_ACTIVATING',
                message: t('server-ai:Error.ApplicationPluginPending')
            })
        }
    }
}
