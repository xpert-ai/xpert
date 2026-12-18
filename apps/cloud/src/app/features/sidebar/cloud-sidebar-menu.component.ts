import { isAssistantRouteActive, viewKeysMatch } from './cloud-sidebar-assistants.utils'
import { CloudSidebarPanelTriggerDirective } from './cloud-sidebar-panel-trigger.directive'
import { CloudSidebarModulePanelComponent } from './cloud-sidebar-module-panel.component'
import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, inject, input, output, viewChild } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NavigationEnd, Router, RouterModule } from '@angular/router'
import { injectWorkspace, injectWorkspaceId } from '@cloud/app/@core/state'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { AIPermissionsEnum, isNil } from '@xpert-ai/contracts'
import { Store } from '../../@core/state'
import { TranslateService, TranslateModule } from '@ngx-translate/core'
import { distinctUntilChanged, filter, map, startWith } from 'rxjs'
import { ActivityCenterService } from '../../@core/services/activity-center.service'
import { ActivityLauncherComponent } from '../chat/activity/activity-launcher.component'
import { CloudSidebarAssistantsComponent } from './cloud-sidebar-assistants.component'
import { CloudSidebarRecentTasksComponent } from './cloud-sidebar-recent-tasks.component'
import { CloudSidebarProjectsComponent } from './cloud-sidebar-projects.component'
import { CloudSidebarWorkspacesComponent } from './cloud-sidebar-workspaces.component'
import { BosiConversationStartIntentService } from '../chat/bosi/bosi-conversation-start-intent.service'
import { ASSISTANT_SETTINGS_VIEW, isLibraryView } from './cloud-sidebar-assistant-content'
import { CloudMenuItem } from './cloud-sidebar-menu.types'
import { modulePanelLinks } from './cloud-sidebar-module-navigation'
import { SettingsNavigationService } from '../setting/settings-navigation.service'
import {
  addWorkspaceMoreMenuItem,
  buildWorkspaceModuleMenuLink,
  buildCloudSidebarMenuGroups,
  type CloudWorkspaceModuleSection,
  type CloudSidebarMenuEntry,
  getWorkspaceModuleSection,
  isCloudMenuRouteForcedActive,
  isCloudMenuRouteSuppressed,
  isCloudMarketplaceHubRoute,
  isCloudResourceLibraryRoute,
  isExternalCloudMenuItem,
  isCloudWorkspaceShellMenuItem,
  isCloudWorkspaceStandaloneRoute,
  isNewBosiTaskMenuItem,
  normalizeMenuPath
} from './cloud-sidebar-menu.utils'

@Component({
  standalone: true,
  selector: 'xp-cloud-sidebar-menu',
  templateUrl: './cloud-sidebar-menu.component.html',
  styleUrl: './cloud-sidebar-menu.component.scss',
  imports: [
    CloudSidebarPanelTriggerDirective,
    CloudSidebarModulePanelComponent,
    CommonModule,
    RouterModule,
    TranslateModule,
    ZardIconComponent,
    ActivityLauncherComponent,
    CloudSidebarAssistantsComponent,
    CloudSidebarRecentTasksComponent,
    CloudSidebarProjectsComponent,
    CloudSidebarWorkspacesComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CloudSidebarMenuComponent {
  readonly collapsed = input(false)
  readonly isMobile = input(false)
  readonly menus = input.required<CloudMenuItem[]>()
  readonly clicked = output<void>()

  private readonly settingsNavigation = inject(SettingsNavigationService)
  readonly #router = inject(Router)
  readonly #selectedWorkspace = injectWorkspace()
  readonly #workspaceId = injectWorkspaceId()
  readonly #conversationStartIntent = inject(BosiConversationStartIntentService)
  readonly assistants = viewChild(CloudSidebarAssistantsComponent)
  readonly projects = viewChild(CloudSidebarProjectsComponent)

  readonly activity = inject(ActivityCenterService)
  readonly activityLauncher = viewChild(ActivityLauncherComponent)
  readonly activityHost = computed(() => (this.canViewChat() ? this.assistants()?.boundXpert()?.id : null))
  openActivity(event: Event) {
    event.stopPropagation()
    void this.activity.open()
  }
  readonly currentUrl = toSignal(
    this.#router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      startWith(null),
      map(() => this.#router.url),
      distinctUntilChanged()
    ),
    { initialValue: this.#router.url }
  )
  private readonly store = inject(Store)
  private readonly rolePermissions = toSignal(this.store.userRolePermissions$)
  readonly canViewChat = computed(() => {
    this.rolePermissions()
    return this.store.hasPermission(AIPermissionsEnum.CHAT_VIEW)
  })
  readonly groups = computed(() => {
    this.rolePermissions()
    const groups = buildCloudSidebarMenuGroups(this.menus(), this.canViewChat())
    const assistants = this.assistants()
    if (!this.canViewChat() || !assistants?.isBosiConfigured()) return groups
    return addWorkspaceMoreMenuItem(groups, assistants.bosiViews().items)
  })
  readonly bosiViews = computed(() => this.assistants()?.bosiViews())
  private readonly translate = inject(TranslateService)
  readonly activeBosiView = computed(() => {
    const url = this.currentUrl()
    const bosi = this.assistants()?.boundXpert()
    const dedicated = /^\/chat\/bosi\/(?:c|assistant)(?:[/?#]|$)/.test(url)
    const generic = bosi && isAssistantRouteActive(url, bosi) && !/^\/chat\/x\/[^/]+\/p\//.test(url)
    if (!dedicated && !generic) return null
    const params = new URLSearchParams(url.split('#')[0].split('?')[1])
    if (!dedicated && (params.get('viewProject') || !isLibraryView(params.get('view')))) return null
    return params.get('view') || null
  })
  readonly libraryActive = computed(
    () => isCloudResourceLibraryRoute(this.currentUrl()) || isLibraryView(this.activeBosiView())
  )

  activateBosiPanel() {
    this.assistants()?.activateBosiPanel()
  }

  bosiActive() {
    if (this.libraryActive() || this.activeBosiView()) return true
    return (
      this.groups()
        .find((group) => group.key === 'work')
        ?.items.some((item) => this.isActive(item)) ?? false
    )
  }

  matchesQuery(item: CloudMenuItem, query: string) {
    return (
      !query.trim() ||
      this.translate
        .instant(this.menuTitleKey(item), { Default: item.title })
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase())
    )
  }

  hasActiveChild(menu: CloudMenuItem) {
    this.currentUrl()

    return !!menu.children?.some((item) => this.isMenuItemActive(item, item.pathMatch !== 'prefix'))
  }

  isExternalLink(item: CloudMenuItem) {
    return isExternalCloudMenuItem(item)
  }

  isMenuItemActive(item: CloudMenuItem, exact = true) {
    if (isLibraryView(item.data?.viewKey)) return this.libraryActive()
    if (item.data?.viewKey) return viewKeysMatch(item.data.viewKey, this.activeBosiView())
    const link = item.link
    if (!link || this.isExternalLink(item)) {
      return false
    }

    const currentUrl = normalizeMenuPath(this.currentUrl())
    if (isNewBosiTaskMenuItem(item)) {
      return !this.activeBosiView() && (currentUrl === '/chat/bosi/c' || currentUrl.startsWith('/chat/bosi/c/'))
    }
    if (item.data?.sidebarSection === 'explore') {
      return isCloudMarketplaceHubRoute(this.currentUrl())
    }

    if (isCloudWorkspaceShellMenuItem(item)) {
      if (isCloudWorkspaceStandaloneRoute(this.currentUrl()) || this.isMoreMenuExpanded()) {
        return false
      }
    }

    if (isCloudMenuRouteSuppressed(currentUrl, item)) {
      return false
    }

    if (isCloudMenuRouteForcedActive(currentUrl, item)) {
      return true
    }

    return this.#router.isActive(link, {
      paths: exact ? 'exact' : 'subset',
      queryParams: 'ignored',
      fragment: 'ignored',
      matrixParams: 'ignored'
    })
  }

  isActive(item: CloudMenuItem) {
    return (
      this.isMenuItemActive(item, item.pathMatch !== 'prefix') ||
      this.hasActiveChild(item) ||
      (item.data?.translationKey === 'More' && this.isExpanded(item))
    )
  }

  private isMoreMenuExpanded() {
    return this.groups()
      .flatMap((group) => group.items)
      .some((item) => item.data?.translationKey === 'More' && this.isExpanded(item))
  }

  isExpanded(menu: CloudMenuItem) {
    if (!menu.children?.length) {
      return false
    }

    return isNil(menu.expanded) ? this.hasActiveChild(menu) : menu.expanded
  }

  visibleChildren(menu: CloudMenuItem) {
    return menu.children?.filter((child) => !child.hidden) ?? []
  }

  routerLinkFor(item: CloudMenuItem) {
    if (
      item.data?.viewKey ||
      item.children?.length ||
      this.isExternalLink(item) ||
      getWorkspaceModuleSection(item) ||
      isNewBosiTaskMenuItem(item)
    ) {
      return null
    }

    return item.link ?? null
  }

  openBosi(event: Event) {
    const first = this.groups()
      .find((group) => group.key === 'work')
      ?.items.find((item) => !item.hidden)
    if (first) this.openPrimaryMenu(event, first)
  }

  openPrimaryMenu(event: Event, item: CloudMenuItem) {
    if (item.hidden) return
    if (isNewBosiTaskMenuItem(item) || getWorkspaceModuleSection(item) || item.data?.action || item.data?.viewKey) {
      this.onMenuClick(event, item)
      return
    }
    // Let the panel select a section without resetting an open catalog or dismissing the phone overlay.
    if (item.data?.panel === 'explore' && (this.isMobile() || this.isActive(item))) return
    // Each module's first entry is available whenever its primary menu is authorized.
    const destination = modulePanelLinks(item.data?.panel, {
      resourceAdmin: false,
      monitoring: false,
      usage: false
    })[0]
    const settingsPage = item.data?.panel === 'settings' ? this.settingsNavigation.groups()[0]?.items[0]?.path : null
    const path =
      item.data?.panel === 'settings'
        ? settingsPage
          ? '/settings/' + settingsPage
          : null
        : (destination?.path ?? item.link)
    if (!path) return
    const target = destination?.queryParams
      ? this.#router.createUrlTree([path], { queryParams: destination.queryParams })
      : path
    void this.#router.navigateByUrl(target).then((navigated) => {
      if (navigated) this.clicked.emit()
    })
  }

  onMenuClick(event: Event, item: CloudMenuItem) {
    if (item.data?.viewKey) {
      event.preventDefault()
      this.openBosiView(item.data.viewKey)
      return
    }
    if (isNewBosiTaskMenuItem(item)) {
      event.preventDefault()
      this.#conversationStartIntent.requestNewConversation()
      void this.#router.navigateByUrl(item.link || '/chat/bosi/c').then((navigated) => {
        if (navigated || normalizeMenuPath(this.#router.url) === '/chat/bosi/c') {
          this.clicked.emit()
        }
      })
      return
    }

    const workspaceSection = getWorkspaceModuleSection(item)
    if (workspaceSection) {
      event.preventDefault()
      this.navigateToWorkspaceModule(workspaceSection)
      return
    }

    if (this.visibleChildren(item).length) {
      event.preventDefault()
      item.expanded = !this.isExpanded(item)
      return
    }

    if (this.isExternalLink(item)) {
      event.preventDefault()
      this.openExternalLink(item)
      return
    }

    this.clicked.emit()
  }

  private openBosiView(key: string) {
    void this.assistants()
      ?.openBosiView(key)
      ?.then((navigated) => {
        if (navigated) this.clicked.emit()
      })
  }

  navigateToWorkspaceModule(section: CloudWorkspaceModuleSection) {
    if (section === 'settings') {
      this.openBosiView(ASSISTANT_SETTINGS_VIEW)
      return
    }
    const workspaceId = this.#selectedWorkspace()?.id ?? this.#workspaceId()
    const link = buildWorkspaceModuleMenuLink(section, workspaceId)

    void this.#router.navigateByUrl(link).then((navigated) => {
      if (navigated) {
        this.clicked.emit()
      }
    })
  }

  onChildClick(event: MouseEvent, item: CloudMenuItem) {
    if (item.data?.viewKey) {
      this.onMenuClick(event, item)
      return
    }
    const workspaceSection = getWorkspaceModuleSection(item)
    if (workspaceSection) {
      event.preventDefault()
      this.navigateToWorkspaceModule(workspaceSection)
      return
    }

    if (this.isExternalLink(item)) {
      event.preventDefault()
      this.openExternalLink(item)
      return
    }

    this.clicked.emit()
  }

  openExternalLink(item: CloudMenuItem) {
    if (!item.link || !this.isExternalLink(item)) {
      return
    }

    globalThis.window?.open(item.link, '_blank', 'noopener,noreferrer')
    this.clicked.emit()
  }

  trackMenuItem(index: number, item: CloudMenuItem) {
    return item.link || item.title || index
  }

  trackMenuEntry(index: number, entry: CloudSidebarMenuEntry) {
    // Keep the assistant state instance when the conditional More entry is inserted or removed.
    return entry.item ? this.trackMenuItem(index, entry.item) : entry.kind
  }

  menuTitleKey(item: CloudMenuItem) {
    if (isLibraryView(item.data?.viewKey)) return 'XP.WorkspaceFiles.Title'
    return item.data?.translationKey ? `XP.MENU.${item.data.translationKey}` : ''
  }

  menuTitleDefault(item: CloudMenuItem) {
    return item.title || item.data?.translationKey || ''
  }

  menuSubtitle(item: CloudMenuItem) {
    return item.data?.subtitleDefault || ''
  }

  menuSubtitleKey(item: CloudMenuItem) {
    return item.data?.subtitleKey || ''
  }

  menuBadge(item: CloudMenuItem) {
    return item.data?.badge ?? null
  }
}
