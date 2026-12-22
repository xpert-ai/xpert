import {
    getPluginApplicationScopes,
    PluginApplicationStatusSummary,
    PluginTemplateApplicationSummary
} from '@xpert-ai/contracts'
import { resolvePluginScreenshot } from './plugin-application-assets'
import type { ResolvedApplication } from './loaded-applications'
import { applicationComposition } from './plugin-application-composition'
import { catalogThumbnail } from '../../shared/catalog-thumbnail'

export function applicationCard(app: PluginTemplateApplicationSummary, withMembers = false) {
    const { id, pluginName, appName, displayName, description, scope, icon } = app
    const { tagline, developer, screenshots } = app.config.presentation ?? {}
    const members = withMembers ? applicationComposition(app).filter((entry) => entry.kind === 'assistant') : null
    return {
        ...(members
            ? {
                  assistantCount: members.length,
                  assistantTitles: members.slice(0, 3).map((entry) => entry.title),
                  assistantTemplateIds: members.slice(0, 3).map(({ templateKey }) => {
                      const separator = pluginName.startsWith('agent-plugin/') ? '/' : ':'
                      return templateKey ? pluginName + separator + templateKey : ''
                  }),
                  hasCover: !!screenshots?.length
              }
            : {}),
        hasCardImages: Boolean(screenshots?.length || (icon && icon.type !== 'emoji')),
        application: {
            id,
            pluginName,
            appName,
            displayName,
            description,
            scope,
            // Keep list-sized icons inline so a directory never needs a thumbnail request per row.
            icon:
                icon && typeof icon.value === 'string' && icon.value.length <= 8192
                    ? { type: icon.type, value: icon.value }
                    : undefined,
            config: { scope: app.config.scope, presentation: { tagline, developer } }
        }
    }
}

export async function applicationCardImages(resolved: ResolvedApplication) {
    const app = resolved.application
    // Keep original slides in detail. Stop after the first usable list cover.
    let cover: string | null = null
    for (const source of app.config.presentation?.screenshots ?? []) {
        cover = await catalogThumbnail(
            resolved.source === 'native' ? resolvePluginScreenshot(resolved.plugin, source) : source,
            640
        )
        if (cover) break
    }
    const raw = app.icon
    const iconSource =
        raw?.type === 'svg'
            ? 'data:image/svg+xml;base64,' + Buffer.from(raw.value).toString('base64')
            : raw?.type === 'image'
              ? raw.value
              : null
    return { cover, icon: iconSource ? await catalogThumbnail(iconSource, 96) : null }
}

export async function discoveryCards(
    apps: ResolvedApplication[],
    manager: boolean,
    withMembers: boolean,
    statusOf: (app: PluginTemplateApplicationSummary) => Promise<PluginApplicationStatusSummary>
) {
    const cards = await Promise.all(
        apps.map(async ({ application, marketplace, pluginVersion }) => {
            const scopes = getPluginApplicationScopes(application.config.scope)
            const effective =
                manager && scopes.includes('personal') ? { ...application, scope: 'personal' as const } : application
            if (!manager && !scopes.includes('organization')) return null
            const status = await statusOf(effective)
            const card = { ...applicationCard(effective, withMembers), marketplace, imageRevision: pluginVersion }
            if (manager) return { ...card, status }
            if (effective.scope !== 'organization' || !['ready', 'degraded'].includes(status.status)) return null
            const { appId, installationScope, initializationAccess } = status
            return { ...card, status: { appId, installationScope, initializationAccess, status: status.status } }
        })
    )
    return cards.filter((card) => card !== null)
}
