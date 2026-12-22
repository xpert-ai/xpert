import type { PluginApplicationDetail, PluginTemplateApplicationSummary } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { pendingInitialization, workspaceWasRemoved } from './application-workspace-reset'
import {
    IPluginApplicationInstallation,
    PluginApplicationStatusSummary,
    PLUGIN_APPLICATION_INSTALLATION_STATUS
} from '@xpert-ai/contracts'
import { Raw, IsNull, Repository } from 'typeorm'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { Xpert } from '../../xpert/xpert.entity'
import { applicationInitializationAccess, applicationInstallationIdentity } from './application-scope'
import { canDiscardApplicationConfiguration } from '../application-setup/plugin-application-setup.service'

export async function applicationStatus(
    xperts: Repository<Xpert>,
    installation: IPluginApplicationInstallation,
    resolvedSlug?: string | null
): Promise<PluginApplicationStatusSummary> {
    const xpert =
        resolvedSlug === undefined && installation.xpertId
            ? await xperts.findOne({
                  select: { id: true, slug: true },
                  loadEagerRelations: false,
                  where: {
                      id: installation.xpertId,
                      latest: true,
                      tenantId: installation.tenantId,
                      organizationId: installation.organizationId,
                      workspaceId: installation.workspaceId
                  }
              })
            : null
    return {
        appId: `${installation.pluginName}:${installation.appName}`,
        installationScope: installation.declaredScope,
        status: installation.status,
        initializationAccess: applicationInitializationAccess({ scope: installation.declaredScope }),
        installationId: installation.id,
        workspaceId: installation.workspaceId,
        xpertId: installation.xpertId,
        assistantSlug: resolvedSlug === undefined ? (xpert?.slug ?? null) : resolvedSlug,
        errorCode: installation.errorCode,
        errorMessage: installation.errorMessage,
        canDiscardConfiguration:
            applicationInitializationAccess({ scope: installation.declaredScope }) === 'allowed' &&
            canDiscardApplicationConfiguration(installation)
    }
}

export async function saveApplicationHealth(
    repository: Repository<PluginApplicationInstallation>,
    installation: PluginApplicationInstallation
) {
    // Health reads must never overwrite a newer release checkpoint.
    await repository.update(
        {
            id: installation.id,
            tenantId: installation.tenantId,
            organizationId: installation.organizationId,
            archivedAt: IsNull(),
            status: PLUGIN_APPLICATION_INSTALLATION_STATUS.READY
        },
        {
            status: installation.status,
            errorCode: installation.errorCode,
            errorMessage: installation.errorMessage
        }
    )
    return installation
}

/** Public discovery projection. Keep workspace, installation and setup details private. */
export function applicationOverview({
    application,
    composition,
    status,
    canUpdate
}: Pick<PluginApplicationDetail, 'application' | 'composition' | 'status' | 'canUpdate'>) {
    const { pluginName, appName } = application
    const { id, displayName, description, scope, icon, config } = application
    return {
        application: {
            id,
            pluginName,
            appName,
            displayName,
            description,
            scope,
            icon,
            config: { scope: config.scope, presentation: config.presentation }
        },
        status: {
            appId: status.appId,
            status: status.status,
            installationScope: scope,
            initializationAccess: status.initializationAccess,
            xpertId: status.xpertId
        },
        composition,
        canUpdate,
        hasSettings: !!config.organizationSetup?.length
    }
}

export async function readApplicationState(
    application: PluginTemplateApplicationSummary,
    installations: Repository<PluginApplicationInstallation>,
    workspaces: Repository<XpertWorkspace>,
    xperts: Repository<Xpert>,
    refreshHealth: (installation: PluginApplicationInstallation) => Promise<PluginApplicationInstallation>
) {
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId()
    const initializationAccess = applicationInitializationAccess(application)
    const pending = {
        installation: null,
        status: {
            appId: application.id,
            installationScope: application.scope,
            status: 'not_installed',
            initializationAccess
        } satisfies PluginApplicationStatusSummary
    }
    if (
        !tenantId ||
        !organizationId ||
        initializationAccess === 'unsupported' ||
        (application.scope === 'personal' && !RequestContext.currentUserId())
    )
        return pending

    const installation = await installations.findOne({ where: applicationInstallationIdentity(application) })
    if (!installation || pendingInitialization(installation)) return pending
    const wasReady = installation.status === PLUGIN_APPLICATION_INSTALLATION_STATUS.READY
    // Revalidate legacy suite false negatives without reviving a replaced or archived installation.
    const recheck =
        application.config.assistantSuite &&
        installation.status === PLUGIN_APPLICATION_INSTALLATION_STATUS.DEGRADED &&
        installation.errorCode === 'resource_missing' &&
        installation.xpertId &&
        installation.workspaceId
    if (recheck) {
        const candidate = Object.assign(new PluginApplicationInstallation(), installation, {
            status: PLUGIN_APPLICATION_INSTALLATION_STATUS.READY,
            errorCode: null,
            errorMessage: null
        })
        const verified = await refreshHealth(candidate)
        if (verified.status === PLUGIN_APPLICATION_INSTALLATION_STATUS.READY) {
            const result = await installations.update(
                {
                    ...applicationInstallationIdentity(application),
                    id: installation.id,
                    archivedAt: IsNull(),
                    status: installation.status,
                    errorCode: 'resource_missing',
                    workspaceId: installation.workspaceId,
                    xpertId: installation.xpertId,
                    updatedAt: Raw((alias) => `date_trunc('milliseconds', ${alias}) = :observed`, {
                        observed: installation.updatedAt
                    })
                },
                { status: verified.status, errorCode: null, errorMessage: null }
            )
            if (result.affected === 1)
                return { installation: verified, status: await applicationStatus(xperts, verified) }
        }
    }
    const current = await refreshHealth(installation)
    // Legacy hard deletions left the installation behind. Never delete data on catalog reads.
    if (
        current.status !== PLUGIN_APPLICATION_INSTALLATION_STATUS.READY &&
        (await workspaceWasRemoved(workspaces, current))
    )
        return pending
    if (wasReady && current.status !== PLUGIN_APPLICATION_INSTALLATION_STATUS.READY)
        await saveApplicationHealth(installations, current)
    return { installation: current, status: await applicationStatus(xperts, current) }
}
