import type { PluginTargetAppMetadata } from '@xpert-ai/contracts'
import { GLOBAL_ORGANIZATION_SCOPE, type ProjectAccessActor } from '@xpert-ai/plugin-sdk'
import { type LoadedPluginRecord, normalizePluginName, type PluginCallerChain } from '@xpert-ai/server-core'
import type { SelectQueryBuilder } from 'typeorm'
import type { XpertProject } from '../entities/project.entity'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { effectivePluginsForScope } from '../../plugin-resource/catalog/effective-loaded-plugins'
import { projectApplicationDefinitions } from './project-type-metadata'

/** Intersect membership with each enclosing plugin's registered application. Never trust a
 * key supplied by a view, a model or the requested project to identify the calling application. */
export function constrainPluginProjects(
    query: SelectQueryBuilder<XpertProject>,
    actor: ProjectAccessActor,
    plugins: LoadedPluginRecord[],
    callers: PluginCallerChain,
    projectIds?: string[]
) {
    if (!callers.length) return
    const effective = effectivePluginsForScope(
        plugins,
        actor.tenantId,
        actor.organizationId ?? GLOBAL_ORGANIZATION_SCOPE
    )
    let applicationScoped = false
    for (const [i, caller] of callers.entries()) {
        if (
            caller.userId !== actor.userId ||
            caller.tenantId !== actor.tenantId ||
            (caller.organizationId ?? null) !== (actor.organizationId ?? null)
        ) {
            query.andWhere('1=0')
            return
        }
        const name = normalizePluginName(caller.pluginName)
        const record = effective.find(
            (plugin) =>
                normalizePluginName(plugin.packageName ?? plugin.name ?? plugin.instance?.meta?.name ?? '') === name
        )
        const target: PluginTargetAppMetadata | undefined = record?.instance?.meta?.targetAppMeta?.xpert
        if (!record || !target || (record.scopeKey ?? record.organizationId) !== caller.scopeKey) {
            query.andWhere('1=0')
            return
        }
        const apps = target.marketplace?.contents?.filter((entry) => entry.type === 'app') ?? []
        // Generic artifact extensions can check a single project they already have, not enumerate projects.
        if (!apps.length && !target.types?.includes('business-app') && projectIds?.length === 1) continue
        const installation = caller.installation
        const selected = installation
            ? apps.filter(
                  (app) => normalizePluginName(installation.pluginName) === name && installation.appName === app.name
              )
            : apps
        if (selected.length !== 1 || !selected[0].name) {
            query.andWhere('1=0')
            return
        }
        const declarations = projectApplicationDefinitions(record.instance.meta.targetAppMeta).filter(
            (app) => app.name === selected[0].name
        )
        if (declarations.length !== 1 || !declarations[0].projectTypes.length) {
            query.andWhere('1=0')
            return
        }
        applicationScoped = true
        // The same type key may be registered by unrelated applications.
        query.andWhere(
            'project.applicationKey = :callerApp' + i + ' AND project.projectTypeKey IN (:...callerTypes' + i + ')',
            {
                ['callerApp' + i]: name + ':' + declarations[0].name,
                ['callerTypes' + i]: declarations[0].projectTypes.map((type) => type.key)
            }
        )
    }
    if (applicationScoped) {
        // Unbound legacy projects remain under the original membership and type checks.
        // A bound project is never returned to a successor installation of the same app.
        const live = query
            .subQuery()
            .select('1')
            .from(PluginApplicationInstallation, 'boundInstallation')
            .where('boundInstallation.id = project.applicationInstallationId')
            .andWhere('boundInstallation.tenantId = project.tenantId')
            .andWhere('boundInstallation.organizationId = project.organizationId')
        query.andWhere('(project.applicationInstallationId IS NULL OR EXISTS ' + live.getQuery() + ')')
    }
}
