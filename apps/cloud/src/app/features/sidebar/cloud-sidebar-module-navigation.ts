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
