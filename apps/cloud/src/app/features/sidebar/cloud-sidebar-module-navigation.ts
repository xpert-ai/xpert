import type { UrlTree } from '@angular/router'
import { exploreLinks, exploreSection, type ExploreSection } from '../explore/explore-navigation'
import type { SidebarPanelLink } from './cloud-sidebar-panel-links.component'
import type { CloudMenuData } from './cloud-sidebar-menu.types'

export type SidebarModuleAccess = { resourceAdmin: boolean; monitoring: boolean; usage: boolean }

/** Explicit module keys and destinations; translated labels never determine navigation or access. */
export function modulePanelLinks(kind: CloudMenuData['panel'], access: SidebarModuleAccess): SidebarPanelLink[] {
  const item = (id: string, translationKey: string, label: string, path: string, icon: string): SidebarPanelLink => ({
    id,
    translationKey,
    label,
    path,
    icon
  })
  switch (kind) {
    case 'applications': {
      const app = exploreLinks.applications
      return [{ ...item(app.id, app.label, app.fallback, '/explore', app.icon), queryParams: app.params }]
    }
    case 'evolution':
      return [
        item('overview', 'XP.AgentEvolution.TabOverview', 'Overview', '/agent-evolution/overview', 'huge-dashboard'),
        item('targets', 'XP.AgentEvolution.TabTargets', 'Targets', '/agent-evolution/targets', 'huge-target'),
        item('learning', 'XP.AgentEvolution.TabLearning', 'Learning', '/agent-evolution/learning', 'huge-idea'),
        item(
          'evaluation',
          'XP.AgentEvolution.TabEvaluation',
          'Evaluation',
          '/agent-evolution/evaluation',
          'huge-flask'
        ),
        item('release', 'XP.AgentEvolution.TabRelease', 'Release', '/agent-evolution/release', 'huge-rocket')
      ]
    case 'plugins':
      return [
        {
          ...item('plugins', 'XP.Plugin.Installed', 'Installed', '/plugins', 'huge-plug'),
          queryParams: { category: 'plugins' },
          queryParamDefaults: { category: 'plugins' }
        },
        {
          ...item('marketplace', 'XP.Plugin.ExploreMarketplace', 'Marketplace', '/plugins', 'huge-store'),
          queryParams: { category: 'marketplace' }
        },
        ...(access.resourceAdmin
          ? [
              {
                ...item('agent-plugins', 'XP.AgentPlugins.PageTitle', 'Agent Plugins', '/plugins', 'huge-bot'),
                queryParams: { category: 'agent-plugins' }
              }
            ]
          : [])
      ]
    case 'mcp':
      return [
        {
          ...item('services', 'XP.Operations.McpServices', 'MCP services', '/operations', 'huge-orbit'),
          queryParams: { section: 'services' },
          queryParamDefaults: { section: 'services' }
        },
        {
          ...item('runtimes', 'XP.Operations.RuntimeInstances', 'Runtime instances', '/operations', 'huge-activity'),
          queryParams: { section: 'runtimes' }
        }
      ]
    case 'models':
      return [
        item('basic', 'XP.KEY_WORDS.Basic', 'Basic', '/copilot/basic', 'huge-brain'),
        ...(access.monitoring
          ? [item('overview', 'XP.Copilot.Overview', 'Overview', '/copilot/overview', 'huge-chart')]
          : []),
        ...(access.monitoring && access.usage
          ? [item('usage', 'XP.Copilot.UsageCenter', 'Usage center', '/copilot/usage', 'huge-pie-chart')]
          : [])
      ]
    case 'approvals':
      return [
        item(
          'requests',
          'XP.MENU.Xpert Access Requests',
          'Assistant access requests',
          '/xpert-access-requests',
          'huge-approval'
        )
      ]
    default:
      return []
  }
}

/** Resolve deep links separately from the URL we generate for a new selection. */
export function explorePanelLinks(url: UrlTree, marketplace: boolean): SidebarPanelLink[] {
  const parts = url.root.children['primary']?.segments.map((segment) => segment.path) ?? []
  const params = url.queryParamMap
  const directory = parts[0] === 'explore' && parts.length === 1
  let section: ExploreSection | undefined
  if (directory) {
    section = exploreSection(params.get('tab'), params.get('catalog'), marketplace)
  } else if (parts[0] === 'explore') {
    if (parts[1] === 'apps') section = 'applications'
    if (parts[1] === 'templates') section = 'templates'
  } else if (parts[0] === 'xpert' && parts[1] === 'w') {
    const requested = parts.length === 2 ? params.get('section') : null
    if (requested === 'skills' || parts[3] === 'bosi-skills') section = 'skills'
    if (requested === 'connectors' || parts[3] === 'bosi-connectors') section = 'connectors'
  }

  const search = directory && params.get('search')
  const workspaceId = directory && section === 'connectors' && params.get('workspaceId')
  const { all, experts, applications, templates, skills, connectors } = exploreLinks
  const visible = marketplace ? [all, experts, applications, templates, skills, connectors] : [skills, connectors]
  return visible.map((link) => ({
    id: link.id,
    path: '/explore',
    label: link.fallback,
    translationKey: link.label,
    icon: link.icon,
    active: section === link.id,
    queryParams: {
      ...link.params,
      ...(search ? { search } : {}),
      ...(link.id === 'connectors' && workspaceId ? { workspaceId } : {})
    }
  }))
}
