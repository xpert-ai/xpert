import type { IconDefinition, TAvatar } from '@cloud/app/@core'
import type { ZardIcon } from '@xpert-ai/headless-ui'
import type { ExploreAgentSquareComponent } from '../agent-square/agent-square.component'
import type { ExploreSection } from '../explore-navigation'

export interface ResourceRow {
  key: string
  kind: Exclude<ExploreSection, 'all'>
  title: string
  description: string
  avatar?: TAvatar | null
  subtitle?: string
  status?: { label: string; dotClass: string }
  featured?: boolean
  icon?: IconDefinition | null
  fallback?: ZardIcon
  action: string
  disabled?: boolean
  run: () => void
  details?: () => void
}

export interface ExpertRow extends ResourceRow {
  kind: 'experts'
  accessLabel?: string
  tags: string[]
  area?: string
  updatedAt?: Date | string
  agentCount?: number
}

export interface TemplateRow extends ResourceRow {
  kind: 'templates'
  category: string
  details: () => void
}

// Give each resource type a place in the first screen, preserving rank within each source.
export function interleave<T>(groups: readonly (readonly T[])[]): T[] {
  const rows: T[] = []
  const length = Math.max(0, ...groups.map((group) => group.length))
  for (let index = 0; index < length; index++) {
    for (const group of groups) {
      if (index < group.length) rows.push(group[index])
    }
  }
  return rows
}

export function catalogGroups(catalog: ExploreAgentSquareComponent): [ExpertRow[], ResourceRow[], TemplateRow[]] {
  const mixed = catalog.directory()
  const applications = mixed
    ? [...catalog.filteredApplications()].sort(
        (a, b) => Number(b.status.status === 'ready') - Number(a.status.status === 'ready')
      )
    : catalog.filteredApplications()
  return [
    catalog.experts().map(
      (item, index): ExpertRow => ({
        key: 'expert-' + item.xpert.id,
        kind: 'experts',
        title: catalog.expertTitle(item),
        avatar: item.xpert.avatar,
        subtitle: mixed ? undefined : catalog.expertCreator(item),
        accessLabel: mixed || catalog.canUseExpert(item) ? undefined : catalog.expertAccessLabel(item),
        area: mixed ? undefined : catalog.expertArea(item),
        tags: mixed ? [] : [...new Set(catalog.expertTags(item))],
        updatedAt: item.xpert.updatedAt,
        agentCount: item.marketplace.technical?.agentCount,
        featured: !mixed && catalog.isFeatured(item, index),
        description: catalog.expertSummary(item) || (mixed ? catalog.expertTags(item).join(' · ') : ''),
        action: catalog.canUseExpert(item) ? 'XP.Explore.Directory.Start' : catalog.expertActionLabel(item),
        disabled: item.accessStatus === 'requested',
        run: () => void catalog.handleExpertAction(item)
      })
    ),
    applications.map(
      (item): ResourceRow => ({
        key: 'app-' + item.application.id,
        kind: 'applications',
        title: catalog.applicationTitle(item),
        subtitle: mixed ? undefined : catalog.applicationSubtitle(item),
        description: catalog.applicationSummary(item) || item.marketplace.tags.join(' · '),
        fallback: item.marketplace.category === 'data-analytics' ? 'huge-activity' : 'huge-layers',
        action: catalog.applicationActionLabel(item),
        disabled: catalog.applicationActionDisabled(item),
        run: () => void catalog.handleApplicationAction(item),
        details: () => catalog.openApplicationDetails(item)
      })
    ),
    catalog.filteredTemplates().map(
      (item): TemplateRow => ({
        key: 'template-' + item.id,
        kind: 'templates',
        avatar: item.avatar,
        category: item.category,
        title: catalog.templateTitle(item),
        subtitle: mixed ? undefined : catalog.templateProvider(item),
        description: catalog.templateSummary(item),
        fallback: item.category === 'Assistant' ? 'huge-headset' : 'huge-bot',
        action: 'XP.Explore.Directory.Create',
        run: () => catalog.openTemplate(item),
        details: () => catalog.openTemplateDetails(item.id)
      })
    )
  ]
}
