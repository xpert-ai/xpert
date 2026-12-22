import type {
  PluginApplicationStatusSummary,
  PluginMarketplaceCategory,
  SetupApplicationAvailability
} from '@xpert-ai/contracts'

// Selection and presentation only. Hosts own navigation and installation permissions.
type Status = PluginApplicationStatusSummary
export type ApplicationState = Status['status'] | 'installable'
export type DirectoryAction =
  | 'install'
  | 'open'
  | 'details'
  | 'switchOrganization'
  | 'initializing'
  | 'resume'
  | 'repair'
  | 'initialize'

export const categories = [
  'business-operations',
  'communication',
  'creativity',
  'data-analytics',
  'developer-tools',
  'education-research',
  'finance',
  'productivity',
  'research',
  'security',
  'travel',
  'sales',
  'other'
] as const satisfies readonly PluginMarketplaceCategory[]

export const directoryCategories = ['featured', ...categories] as const
export const directoryStates = [
  'installable',
  'not_installed',
  'configuring',
  'initializing',
  'ready',
  'degraded',
  'failed'
] as const satisfies readonly ApplicationState[]
export function isListed(status?: Status) {
  return (
    status?.status === 'ready' ||
    (status?.status === 'degraded' && status.installationScope === 'organization') ||
    status?.initializationAccess !== 'role_required'
  )
}

export function applicationState(status?: Status): ApplicationState {
  return status?.status ?? 'installable'
}

export function canReconfigure(status?: Status) {
  return status?.status === 'ready' && status.initializationAccess === 'allowed'
}

export function applicationAction(status?: Status): DirectoryAction {
  if (!status) return 'install'
  if (status.status === 'ready') return 'open'
  if (status.initializationAccess === 'organization_required') return 'switchOrganization'
  if (status.initializationAccess !== 'allowed') return 'details'
  switch (status.status) {
    case 'configuring':
      return 'resume'
    case 'initializing':
      return 'initializing'
    case 'failed':
    case 'degraded':
      return 'repair'
    default:
      return 'initialize'
  }
}

export function applicationBadge(availability: SetupApplicationAvailability, status?: Status) {
  if (availability === 'activating' || availability === 'unavailable') return availability
  switch (status?.status) {
    case 'degraded':
    case 'failed':
      return 'degraded'
    case 'configuring':
    case 'initializing':
    case 'ready':
      return status.status
    default:
      return undefined
  }
}

export function applicationKeywords(app: {
  pluginName: string
  appName: string
  title: string
  description?: string
  tagline?: string
  developer?: string
  category?: string
  tags?: readonly string[]
}) {
  const fields = [
    app.pluginName,
    app.appName,
    app.title,
    app.description,
    app.tagline,
    app.developer,
    app.category,
    ...(app.tags ?? [])
  ]
  return fields.filter(Boolean).join(' ').toLowerCase()
}

export function matchesApplication(
  row: { category?: string; featured?: boolean; state: ApplicationState; keywords: string },
  term: string,
  category?: string | null,
  state?: ApplicationState | null
) {
  return (
    (!category ||
      category === 'all' ||
      (category === 'featured' ? !!row.featured || row.category === 'featured' : row.category === category)) &&
    (!state || row.state === state) &&
    row.keywords.includes(term.trim().toLowerCase())
  )
}

// Only send the presentation and available actions to the detail frame. The setup
// dialog requests its own fresh preflight after the user chooses to configure.
export function applicationOverview(detail: import('@xpert-ai/contracts').PluginApplicationDetail) {
  const { application, status, composition, canUpdate } = detail
  const { pluginName, appName, displayName, description, scope, icon, id, config } = application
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
      initializationAccess: status.initializationAccess,
      installationScope: status.installationScope
    },
    composition,
    canOpen: !!(status.assistantSlug || status.xpertId),
    canUpdate: canUpdate === true,
    canEditSettings: canEditSettings(status, !!config.organizationSetup?.length)
  }
}
export function canEditSettings(status: Status, hasSettings: boolean) {
  return (
    hasSettings &&
    !!status.xpertId &&
    status.initializationAccess === 'allowed' &&
    (status.status === 'ready' || status.status === 'degraded')
  )
}
export type ApplicationOverview = ReturnType<typeof applicationOverview>
