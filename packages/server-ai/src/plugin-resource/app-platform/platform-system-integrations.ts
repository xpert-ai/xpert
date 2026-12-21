import type {
    AppPlatformApp,
    IPluginApplicationInstallation,
    PluginApplicationDetail,
    PluginApplicationSystemIntegrationSelection,
    PluginTemplateApplicationSummary
} from '@xpert-ai/contracts'
import {
    hasBinding,
    selectSystemIntegrations,
    systemIntegrationError
} from '../application/application-system-integration-bindings'

/** Reject typos, but leave a sibling's choices for its own scoped preflight. */
export async function configuredForApp(
    detail: PluginApplicationDetail,
    configured: Record<string, PluginApplicationSystemIntegrationSelection> = {},
    app: AppPlatformApp,
    apps: AppPlatformApp[],
    definition: (ref: AppPlatformApp['appRef']) => Promise<PluginTemplateApplicationSummary>
) {
    const keys = new Set(detail.preflight.systemIntegrationRequirements?.map(({ key }) => key))
    const unknown = new Set(Object.keys(configured).filter((key) => !keys.has(key)))
    if (!unknown.size) return configured
    for (const sibling of apps) {
        if (sibling.key === app.key || sibling.configurationRef !== app.configurationRef) continue
        const { config } = await definition(sibling.appRef)
        for (const { key } of config.systemIntegrations ?? []) unknown.delete(key)
        if (!unknown.size) break
    }
    if (unknown.size) throw systemIntegrationError(unknown.values().next().value, 'system_integration_unavailable')
    return Object.fromEntries(Object.entries(configured).filter(([key]) => keys.has(key)))
}

/** A failed first attempt may have allocated an installation ID without committing bindings. */
export function platformSystemIntegrations(
    detail: PluginApplicationDetail,
    configured: Record<string, PluginApplicationSystemIntegrationSelection>,
    retry?: Pick<IPluginApplicationInstallation, 'resourceRefs'> | null
) {
    const requirements = detail.preflight.systemIntegrationRequirements ?? []
    if (!requirements.length && !Object.keys(configured).length) return undefined
    const selections = new Map(Object.entries(configured))
    for (const { key, selected, optional, options } of requirements) {
        if (selections.has(key)) continue
        if (selected) {
            selections.set(key, selected)
            continue
        }
        if (optional) continue
        if (
            !options.length ||
            detail.status?.errorCode === 'system_integration_unavailable' ||
            hasBinding(key, retry?.resourceRefs)
        )
            throw systemIntegrationError(key, 'system_integration_unavailable')
        if (options.length !== 1 || (detail.status?.installationId && !retry))
            throw systemIntegrationError(key, 'system_integration_required')
        const option = options[0]
        selections.set(
            key,
            option.kind === 'integration'
                ? { kind: option.kind, integrationId: option.integrationId }
                : {
                      kind: option.kind,
                      transformerType: option.transformerType,
                      transformerIntegration: option.transformerIntegration
                  }
        )
    }
    const input = Object.fromEntries(selections)
    selectSystemIntegrations(requirements, input)
    return input
}
