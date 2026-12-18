import { KNOWLEDGEBASE_WORKBENCH_VIEW_KEY } from '../chat/bosi/conversation-detail/citations/knowledgebase'
import { ASSISTANT_SETTINGS_VIEW, isLibraryView, type AssistantMenuItem } from './cloud-sidebar-assistant-content'
import { CloudMenuItem } from './cloud-sidebar-menu.types'

export type CloudSidebarMenuGroupKey = 'work' | 'modules' | 'management'

export interface CloudSidebarMenuEntry {
  kind: 'menu' | 'assistants'
  item: CloudMenuItem | null
}

export interface CloudSidebarMenuGroup {
  key: CloudSidebarMenuGroupKey
  titleKey: string
  titleDefault: string
  items: CloudMenuItem[]
  primaryItems?: CloudMenuItem[]
  entries: CloudSidebarMenuEntry[]
}

export type CloudWorkspaceModuleSection = 'skills' | 'connectors' | 'files' | 'knowledges' | 'settings'

const CHAT_TASKS_MENU_PATH = '/chat/tasks'
const MANAGEMENT_MENU_ORDER = [
  '/plugins',
  '/operations',
  '/copilot/basic',
  '/xpert-access-requests',
  '/settings'
] as const

export function buildCloudSidebarMenuGroups(menus: CloudMenuItem[], showAssistants = false): CloudSidebarMenuGroup[] {
  const visibleMenus = (menus ?? []).filter((menu) => !menu.hidden)
  const managementMenus = visibleMenus
    .filter(isManagementCloudMenuItem)
    .sort((a, b) => managementMenuRank(a) - managementMenuRank(b))
  const assistantTrailingWorkMenus = visibleMenus.filter(isAssistantTrailingWorkMenuItem)
  const workMenus = visibleMenus.filter((item) => isWorkCloudMenuItem(item) && !isAssistantTrailingWorkMenuItem(item))
  const primaryItems = visibleMenus.filter(isPrimaryWorkItem)
  const moduleMenus = visibleMenus.filter(
    (item) => !isWorkCloudMenuItem(item) && !isManagementCloudMenuItem(item) && !isPrimaryWorkItem(item)
  )

  const groups: CloudSidebarMenuGroup[] = [
    {
      key: 'work',
      titleKey: 'XP.MenuGroup.WorkEntries',
      titleDefault: 'Work',
      items: [...workMenus, ...assistantTrailingWorkMenus],
      primaryItems,
      entries: [
        ...workMenus.map(createMenuEntry),
        ...assistantTrailingWorkMenus.map(createMenuEntry),
        { kind: 'assistants', item: null }
      ]
    },
    {
      key: 'modules',
      titleKey: 'XP.MenuGroup.FeatureModules',
      titleDefault: 'Features',
      items: moduleMenus,
      entries: moduleMenus.map(createMenuEntry)
    },
    {
      key: 'management',
      titleKey: 'XP.MenuGroup.Management',
      titleDefault: 'Management',
      items: managementMenus,
      entries: managementMenus.map(createMenuEntry)
    }
  ]

  return groups.filter(
    (group) => group.items.length || group.primaryItems?.length || (showAssistants && group.key === 'work')
  )
}

export function addWorkspaceConnectorMenuItem(groups: CloudSidebarMenuGroup[], workspaceId?: string | null) {
  const normalizedWorkspaceId = workspaceId?.trim()

  const connector: CloudMenuItem = {
    title: 'Connectors',
    icon: 'huge-share',
    link: buildWorkspaceModuleMenuLink('connectors', normalizedWorkspaceId),
    pathMatch: 'prefix',
    data: {
      translationKey: 'Connectors',
      workspaceSection: 'connectors'
    }
  }

  const workGroups = ensureWorkMenuGroup(groups)

  return workGroups.map((group) => {
    if (
      group.key !== 'work' ||
      group.items.some((item) => item.data?.translationKey === connector.data?.translationKey)
    ) {
      return group
    }

    return sortWorkMenuGroup(group, connector)
  })
}

export function addWorkspaceSkillMenuItem(groups: CloudSidebarMenuGroup[], workspaceId?: string | null) {
  const normalizedWorkspaceId = workspaceId?.trim()

  const skill: CloudMenuItem = {
    title: 'Skills',
    icon: 'huge-pencil-ruler',
    link: buildWorkspaceModuleMenuLink('skills', normalizedWorkspaceId),
    pathMatch: 'prefix',
    data: {
      translationKey: 'Skills',
      workspaceSection: 'skills'
    }
  }

  const workGroups = ensureWorkMenuGroup(groups)

  return workGroups.map((group) => {
    if (group.key !== 'work' || group.items.some((item) => item.data?.translationKey === skill.data?.translationKey)) {
      return group
    }

    return sortWorkMenuGroup(group, skill)
  })
}

export function addWorkspaceMoreMenuItem(groups: CloudSidebarMenuGroup[], views: Pick<AssistantMenuItem, 'viewKey'>[]) {
  const library = views.find((view) => isLibraryView(view.viewKey))
  const knowledge = views.find(
    ({ viewKey }) =>
      viewKey === KNOWLEDGEBASE_WORKBENCH_VIEW_KEY ||
      viewKey === `${KNOWLEDGEBASE_WORKBENCH_VIEW_KEY}__${KNOWLEDGEBASE_WORKBENCH_VIEW_KEY}`
  )
  const settings = views.find((view) => view.viewKey === ASSISTANT_SETTINGS_VIEW)
  const children: CloudMenuItem[] = []
  if (library)
    children.push({
      title: 'Resource library',
      icon: 'huge-folder',
      data: { viewKey: library.viewKey }
    })
  if (knowledge)
    children.push({
      title: 'Knowledgebase',
      icon: 'huge-book',
      data: { translationKey: 'Knowledgebase', viewKey: knowledge.viewKey }
    })
  if (settings)
    children.push({
      title: 'Assistant settings',
      icon: 'huge-sliders',
      data: { translationKey: 'Assistant settings', viewKey: settings.viewKey }
    })
  if (!children.length) return groups
  const more: CloudMenuItem = {
    title: 'More',
    icon: 'huge-apps',
    data: { translationKey: 'More' },
    children
  }

  return ensureWorkMenuGroup(groups).map((group) => {
    if (group.key !== 'work' || group.items.some((item) => item.data?.translationKey === 'More')) {
      return group
    }

    return sortWorkMenuGroup(group, more)
  })
}

export function getWorkspaceModuleSection(item: CloudMenuItem): CloudWorkspaceModuleSection | null {
  const section = item.data?.workspaceSection
  return section === 'skills' ||
    section === 'connectors' ||
    section === 'files' ||
    section === 'knowledges' ||
    section === 'settings'
    ? section
    : null
}

export function isNewBosiTaskMenuItem(item: CloudMenuItem) {
  return item.data?.action === 'newBosiConversation'
}

export function buildWorkspaceModuleMenuLink(section: CloudWorkspaceModuleSection, workspaceId?: string | null) {
  if (section === 'settings') {
    return '/chat/bosi'
  }

  const normalizedWorkspaceId = workspaceId?.trim()
  if (section === 'connectors') {
    return normalizedWorkspaceId
      ? `/explore?tab=connectors&workspaceId=${encodeURIComponent(normalizedWorkspaceId)}`
      : '/explore?tab=connectors'
  }
  return normalizedWorkspaceId
    ? `/xpert/w/${encodeURIComponent(normalizedWorkspaceId)}/${workspaceModuleRouteSegment(section)}`
    : `/xpert/w?section=${section}`
}

function workspaceModuleRouteSegment(section: CloudWorkspaceModuleSection) {
  if (section === 'skills') {
    return 'bosi-skills'
  }
  if (section === 'knowledges') {
    return 'bosi-knowledges'
  }
  return section
}

function ensureWorkMenuGroup(groups: CloudSidebarMenuGroup[]) {
  if (groups.some((group) => group.key === 'work')) {
    return groups
  }

  return [
    {
      key: 'work' as const,
      titleKey: 'XP.MenuGroup.WorkEntries',
      titleDefault: 'Work',
      items: [],
      entries: [{ kind: 'assistants' as const, item: null }]
    },
    ...groups
  ]
}

function sortWorkMenuGroup(group: CloudSidebarMenuGroup, item: CloudMenuItem): CloudSidebarMenuGroup {
  const items = [...group.items, item].sort((a, b) => workMenuRank(a) - workMenuRank(b))
  const menuEntries = group.entries.filter((entry) => entry.item)
  const assistantEntries = group.entries.filter((entry) => !entry.item)
  const entries = [...menuEntries, createMenuEntry(item)]
    .sort((a, b) => workMenuRank(a.item) - workMenuRank(b.item))
    .concat(assistantEntries)

  return { ...group, items, entries }
}

function workMenuRank(item: CloudMenuItem | null) {
  const path = item?.link ?? ''
  if (item?.data?.translationKey === 'Assistant') {
    return 1
  }
  if (item?.data?.action === 'newBosiConversation' || path === '/chat/bosi/c') {
    return 0
  }
  if (item?.data?.workspaceSection === 'skills') {
    return 2
  }
  if (item?.data?.workspaceSection === 'connectors') {
    return 3
  }
  if (path === '/chat/tasks') {
    return 4
  }
  if (item?.data?.translationKey === 'More') {
    return 5
  }
  return 5
}

export function isExternalCloudMenuItem(item: CloudMenuItem) {
  return item.external === true || /^https?:\/\//i.test(item.link ?? '')
}

export function isCloudMenuRouteSuppressed(currentUrl: string, item: CloudMenuItem) {
  const inactivePathPrefixes = item.data?.inactivePathPrefixes

  return (
    Array.isArray(inactivePathPrefixes) &&
    inactivePathPrefixes.some(
      (prefix) => typeof prefix === 'string' && (currentUrl === prefix || currentUrl.startsWith(`${prefix}/`))
    )
  )
}

export function isCloudMenuRouteForcedActive(currentUrl: string, item: CloudMenuItem) {
  const activePathPrefixes = item.data?.activePathPrefixes

  return (
    Array.isArray(activePathPrefixes) &&
    activePathPrefixes.some(
      (prefix) => typeof prefix === 'string' && (currentUrl === prefix || currentUrl.startsWith(`${prefix}/`))
    )
  )
}

/**
 * Workspace pages promoted to standalone sidebar modules should not also
 * activate the parent workspace entry.
 */
export function isCloudWorkspaceStandaloneRoute(currentUrl: string) {
  return (
    isCloudMarketplaceWorkspaceRoute(currentUrl) ||
    isCloudResourceLibraryRoute(currentUrl) ||
    /^\/xpert\/w\/[^/]+\/(?:bosi-knowledges|settings)(?:\/|$)/.test(normalizeMenuPath(currentUrl))
  )
}

function requestedWorkspaceSection(url: string) {
  if (normalizeMenuPath(url) !== '/xpert/w') return null
  return new URLSearchParams(url.split('#')[0].split('?')[1]).get('section')
}

function isCloudMarketplaceWorkspaceRoute(url: string) {
  const section = requestedWorkspaceSection(url)
  return (
    section === 'skills' ||
    section === 'connectors' ||
    /^\/xpert\/w\/[^/]+\/bosi-(?:connectors|skills)(?:\/|$)/.test(normalizeMenuPath(url))
  )
}

export function isCloudResourceLibraryRoute(url: string) {
  return requestedWorkspaceSection(url) === 'files' || /^\/xpert\/w\/[^/]+\/files(?:\/|$)/.test(normalizeMenuPath(url))
}

export function isCloudMarketplaceHubRoute(url: string) {
  return /^\/explore(?:\/|$)/.test(normalizeMenuPath(url)) || isCloudMarketplaceWorkspaceRoute(url)
}

function isPrimaryWorkItem(item: CloudMenuItem) {
  return item.data?.sidebarSection === 'explore'
}

export function isCloudWorkspaceShellMenuItem(item: CloudMenuItem) {
  return normalizeMenuPath(item.link ?? '') === '/xpert'
}

function isWorkCloudMenuItem(item: CloudMenuItem) {
  const path = readMenuPath(item)
  return (
    path === '/chat/event-inbox' ||
    path === '/chat' ||
    path === '/chat/bosi' ||
    path.startsWith('/chat/bosi/c') ||
    isAssistantTrailingWorkMenuItem(item)
  )
}

function isAssistantTrailingWorkMenuItem(item: CloudMenuItem) {
  return readMenuPath(item) === CHAT_TASKS_MENU_PATH
}

function isManagementCloudMenuItem(item: CloudMenuItem) {
  const path = readMenuPath(item)
  return item.admin === true || MANAGEMENT_MENU_ORDER.includes(path as (typeof MANAGEMENT_MENU_ORDER)[number])
}

function managementMenuRank(item: CloudMenuItem) {
  const index = MANAGEMENT_MENU_ORDER.indexOf(readMenuPath(item) as (typeof MANAGEMENT_MENU_ORDER)[number])
  if (index >= 0) {
    return index
  }

  return item.admin ? MANAGEMENT_MENU_ORDER.length : MANAGEMENT_MENU_ORDER.length + 1
}

function readMenuPath(item: CloudMenuItem) {
  return normalizeMenuPath(item.link ?? '')
}

export function normalizeMenuPath(path: string) {
  const [pathname] = path.split(/[?#]/)
  const normalized = (pathname || '').replace(/\/+$/, '')

  return normalized || pathname || ''
}

function createMenuEntry(item: CloudMenuItem): CloudSidebarMenuEntry {
  return {
    kind: 'menu',
    item
  }
}
