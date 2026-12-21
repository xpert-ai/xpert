import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    getPluginApplicationScopes,
    SetupApplicationCatalogItem,
    SetupApplicationPluginReadiness
} from '@xpert-ai/contracts'
import {
    EnsureSetupApplicationPluginCommand,
    ListSetupApplicationIdentitiesQuery,
    ListSetupApplicationsQuery,
    GetApplicationPluginReadinessQuery
} from '@xpert-ai/server-core'
import { t } from 'i18next'
import { ListAgentPluginApplicationsQuery } from '../../agent-plugin/applications/queries/list-applications.query'
import type { ResolvedApplication } from '../../plugin-resource/application/loaded-applications'
import { ApplicationReadOptions } from '../../plugin-resource/application/application-install-options'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'

@Injectable()
export class OnboardingApplicationCatalogService {
    constructor(
        private readonly applications: PluginApplicationService,
        private readonly queries: QueryBus,
        private readonly commands: CommandBus
    ) {}

    async ensurePlugin(pluginName: string, appName: string) {
        const { success, restartRequired } = await this.commands.execute(
            new EnsureSetupApplicationPluginCommand(pluginName, appName)
        )
        return { success, restartRequired }
    }

    /** Progress records membership in the directory, not readiness or installation health. */
    async identities() {
        const curated = await this.queries.execute(new ListSetupApplicationIdentitiesQuery())
        const loaded = (await this.applications.getDefinitions('organization'))
            .filter((app) => getPluginApplicationScopes(app.config.scope).includes('organization'))
            .map(({ pluginName, appName }) => ({ pluginName, appName }))
        return [...curated, ...loaded]
    }

    async catalog(options: ApplicationReadOptions = {}): Promise<SetupApplicationCatalogItem[]> {
        const available = (await this.applications.getCatalog('organization', options)).filter(({ application }) =>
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

    private async pluginReadiness(pluginName: string, appName: string): Promise<SetupApplicationPluginReadiness> {
        const native = await this.queries.execute(new GetApplicationPluginReadinessQuery(pluginName, appName))
        if (native.ready || native.plugins.length) return native

        // File packages have no native server runtime. Recheck the caller's enabled, verified installation
        // on each request, including completion after a catalog page has been open for a while.
        const packages = await this.queries.execute<ListAgentPluginApplicationsQuery, ResolvedApplication[]>(
            new ListAgentPluginApplicationsQuery('organization', false, { pluginName, appName })
        )
        const ready = packages.some(
            ({ source, application }) =>
                source === 'agent-plugin' &&
                application.pluginName === pluginName &&
                application.appName === appName &&
                getPluginApplicationScopes(application.config.scope).includes('organization')
        )
        return ready ? { ready: true, plugins: [] } : native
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
