import type { ZardIcon } from '@xpert-ai/headless-ui'
import { normalizeExploreTab } from './explore-route-state'

export type AgentSquareCatalog = 'experts' | 'applications' | 'templates'
export const DEFAULT_CATALOG: AgentSquareCatalog = 'experts'
export type ExploreSection = 'all' | AgentSquareCatalog | 'skills' | 'connectors'

export interface ExploreLink {
  id: ExploreSection
  icon: ZardIcon
  label: string
  search: string
  params: { tab?: string; catalog?: string }
}

export const exploreLinks = {
  all: {
    id: 'all',
    icon: 'huge-apps',
    label: 'XP.Explore.AgentSquare.All',
    search: 'XP.Explore.Directory.Search',
    params: {}
  },
  experts: {
    id: 'experts',
    icon: 'huge-user-single',
    label: 'XP.Explore.AgentSquare.Catalog.Experts',
    search: 'XP.Explore.AgentSquare.SearchExpertsPlaceholder',
    params: { tab: 'agent-square' }
  },
  applications: {
    id: 'applications',
    icon: 'huge-dashboard',
    label: 'XP.Explore.AgentSquare.Catalog.Applications',
    search: 'XP.Explore.Directory.SearchApps',
    params: { catalog: 'applications' }
  },
  templates: {
    id: 'templates',
    icon: 'huge-bot',
    label: 'XP.Explore.AgentSquare.Catalog.Templates',
    search: 'XP.Explore.Directory.SearchTemplates',
    params: { catalog: 'templates' }
  },
  skills: {
    id: 'skills',
    icon: 'huge-pencil-ruler',
    label: 'XP.Explore.SkillsTab',
    search: 'XP.Explore.SkillSearchPlaceholder',
    params: { tab: 'skills' }
  },
  connectors: {
    id: 'connectors',
    icon: 'huge-plug',
    label: 'XP.Explore.ConnectorsTab',
    search: 'XP.Xpert.SearchConnectors',
    params: { tab: 'connectors' }
  }
} satisfies Record<ExploreSection, ExploreLink>

export function exploreSection(tab: string | null, catalog: string | null, enabled: boolean): ExploreSection {
  const current = normalizeExploreTab(tab, enabled)
  if (current !== 'agent-square') return current
  return catalog || tab === 'agents' || tab === 'agent-square' ? normalizeAgentSquareCatalog(catalog) : 'all'
}

export function normalizeAgentSquareCatalog(value: string | null | undefined): AgentSquareCatalog {
  if (value === 'applications' || value === 'apps') {
    return 'applications'
  }
  if (value === 'templates' || value === 'template') {
    return 'templates'
  }
  return DEFAULT_CATALOG
}
