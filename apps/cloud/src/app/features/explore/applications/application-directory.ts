import {
  isListed,
  applicationState,
  applicationKeywords,
  matchesApplication,
  type ApplicationState
} from '../../../../../../../libs/utils/application-directory'
import type {
  PluginMarketplaceCategory,
  PluginMarketplaceResponse,
  SetupApplicationCatalogItem,
  PluginLevel
} from '@xpert-ai/contracts'
import type { ApplicationCard } from '@cloud/app/@core/services/plugin-application.service'
import { localizedCatalogText } from '../agent-square/catalog-text'

export const applicationStatusKeys = {
  installable: 'XP.EntryOnboarding.NotInstalled',
  not_installed: 'XP.Explore.Application.Status.NotInstalled',
  configuring: 'XP.Explore.Application.Status.Configuring',
  initializing: 'XP.Explore.Application.Status.Initializing',
  ready: 'XP.Explore.Application.Status.Ready',
  degraded: 'XP.Explore.Application.Status.Degraded',
  failed: 'XP.Explore.Application.Status.Failed'
}

export type { ApplicationState }
export type AppGroup = 'official' | 'community' | 'installed'

export interface DirectoryApplication {
  item: SetupApplicationCatalogItem
  card?: ApplicationCard
  title: string
  description: string
  keywords: string
  category?: PluginMarketplaceCategory
  featured?: boolean
  group: AppGroup
  state: ApplicationState
  level?: PluginLevel
}

// Keep the curated order independent of the order in which the two catalogs arrive.
const featuredIds = [
  '@xpert-ai/plugin-execution-observability:execution-observability',
  '@xpert-ai/plugin-live-dashboard:live-dashboard',
  '@xpert-ai/plugin-skill-engineering:skill_engineering'
]

export function directoryApplications(
  cards: ApplicationCard[],
  market: PluginMarketplaceResponse | undefined,
  language: string
) {
  const rows = new Map<string, DirectoryApplication>()
  function add(
    item: SetupApplicationCatalogItem,
    group: AppGroup,
    category: PluginMarketplaceCategory | undefined,
    tags: string[],
    card?: ApplicationCard,
    level?: PluginLevel
  ) {
    // Render SVGs as images. Do not pass marketplace styles through to the host page.
    if (item.icon) {
      const { type, value } = item.icon
      item = {
        ...item,
        icon:
          type === 'svg'
            ? { type: 'image', value: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(value) }
            : { type, value }
      }
    }
    const title = localizedCatalogText(item.displayName, language) || item.appName
    const description = localizedCatalogText(item.description, language) || tags.join(' · ')
    const keywords = applicationKeywords({
      title,
      description: card ? localizedCatalogText(card.application.description, language) : description,
      tagline: description,
      appName: item.appName,
      pluginName: item.pluginName,
      developer: card?.application.config.presentation?.developer,
      category,
      tags
    })
    rows.set(item.id, {
      item,
      card,
      title,
      description,
      keywords,
      featured: card?.marketplace.featured,
      category,
      group,
      level,
      state: applicationState(card?.status)
    })
  }
  const origins = new Map<string, AppGroup>()
  for (const plugin of market?.items ?? []) {
    const pluginName = plugin.packageName || plugin.name
    const group = plugin.section === 'official' ? 'official' : 'community'
    const category = plugin.targetAppMeta?.xpert?.marketplace?.category
    for (const app of plugin.contributions ?? []) {
      if (app.type !== 'app') continue
      const id = pluginName + ':' + app.name
      origins.set(id, group)
      if (plugin.installed || plugin.deprecated || rows.has(id)) continue
      add(
        {
          id,
          pluginName,
          appName: app.name,
          icon: app.icon,
          displayName: app.displayName ?? app.name,
          description: app.description,
          availability: 'installable'
        },
        group,
        category,
        app.tags ?? [],
        undefined,
        plugin.level
      )
    }
  }
  for (const card of cards) {
    const { application: app, marketplace, status } = card
    const { pluginName, appName, displayName, icon } = app
    const id = pluginName + ':' + appName
    // The loaded definition owns state and actions, even if a marketplace cache still reports it missing.
    rows.delete(id)
    if (!isListed(status)) continue
    add(
      {
        id,
        pluginName,
        appName,
        displayName,
        icon,
        description: app.config.presentation?.tagline ?? app.description,
        availability: 'available'
      },
      origins.get(id) ?? 'installed',
      marketplace.category,
      marketplace.tags,
      card
    )
  }
  return [...rows.values()]
}

export function partitionApplications(
  rows: DirectoryApplication[],
  search: string,
  category: PluginMarketplaceCategory | null,
  state: ApplicationState | null,
  missingCovers?: ReadonlySet<string>,
  management = false
) {
  const term = search.trim()
  const filtering = !!(term || category || state)
  const featured =
    filtering || management
      ? []
      : featuredIds.flatMap((id) =>
          rows.filter((row) => row.item.id === id && row.card?.hasCardImages && !missingCovers?.has(id))
        )
  const more = rows.filter((row) => !featured.includes(row) && matchesApplication(row, term, category, state))
  const groups = (['official', 'community', 'installed'] as const)
    .map((key) => ({ key, rows: more.filter((row) => row.group === key) }))
    .filter((group) => group.rows.length)
  return { featured, groups, filtering }
}
