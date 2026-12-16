import { CloudSidebarPanelTriggerDirective } from './cloud-sidebar-panel-trigger.directive'
import { CloudSidebarModulePanelComponent } from './cloud-sidebar-module-panel.component'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  ViewContainerRef,
  viewChild
} from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NavigationEnd, Router, RouterModule } from '@angular/router'
import { injectWorkspace, injectWorkspaceId } from '@cloud/app/@core/state'
import { ZardIconComponent, ZardMenuImports, ZardTooltipImports } from '@xpert-ai/headless-ui'
import { AIPermissionsEnum, isNil } from '@xpert-ai/contracts'
import { Store } from '../../@core/state'
import { TranslateService, TranslateModule } from '@ngx-translate/core'
import { distinctUntilChanged, filter, map, startWith } from 'rxjs'
import { ActivityCenterService } from '../../@core/services/activity-center.service'
import { WorkbenchViewNavigation } from '../../@core/services/workbench-view-navigation.service'
import { ActivityLauncherComponent } from '../chat/activity/activity-launcher.component'
import { CloudSidebarAssistantsComponent } from './cloud-sidebar-assistants.component'
import { CloudSidebarRecentTasksComponent } from './cloud-sidebar-recent-tasks.component'
import { CloudSidebarProjectsComponent } from './cloud-sidebar-projects.component'
import { CloudSidebarWorkspacesComponent } from './cloud-sidebar-workspaces.component'
import { BosiConversationStartIntentService } from '../chat/bosi/bosi-conversation-start-intent.service'
import { XpertSettingsService } from '../../@core/services/xpert-settings.service'
import { ASSISTANT_LIBRARY_VIEW } from './cloud-sidebar-assistant-content'
import { isAssistantRouteActive } from './cloud-sidebar-assistants.utils'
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
    CloudSidebarWorkspacesComponent,
    ...ZardMenuImports,
    ...ZardTooltipImports
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CloudSidebarMenuComponent {
  readonly collapsed = input(false)
  readonly isMobile = input(false)
  readonly menus = input.required<CloudMenuItem[]>()
  readonly clicked = output<void>()

  private readonly settings = inject(XpertSettingsService)
  private readonly settingsNavigation = inject(SettingsNavigationService)
  private readonly viewContainerRef = inject(ViewContainerRef)
  readonly #router = inject(Router)
  readonly #views = inject(WorkbenchViewNavigation)
  readonly #selectedWorkspace = injectWorkspace()
  readonly #workspaceId = injectWorkspaceId()
  readonly #conversationStartIntent = inject(BosiConversationStartIntentService)
  private readonly assistants = viewChild(CloudSidebarAssistantsComponent)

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
    return this.store.hasPermission(AIPermissionsEnum.XPERT_EDIT) && this.assistants()?.isBosiConfigured()
      ? addWorkspaceMoreMenuItem(groups, !!this.assistants()?.bosiLibrary())
      : groups
  })

  private readonly translate = inject(TranslateService)
  readonly libraryActive = computed(() => {
    const url = this.currentUrl()
    if (isCloudResourceLibraryRoute(url)) return true
    const bosi = this.assistants()?.boundXpert()
    const dedicated = /^\/chat\/bosi\/(?:c|assistant)(?:[/?#]|$)/.test(url)
    const generic = bosi && isAssistantRouteActive(url, bosi) && !/^\/chat\/x\/[^/]+\/p\//.test(url)
    if (!dedicated && !generic) return false
    const params = new URLSearchParams(url.split('#')[0].split('?')[1])
    return params.get('view') === ASSISTANT_LIBRARY_VIEW && !params.get('viewProject')
  })

  activateBosiPanel() {
    this.assistants()?.activateBosiPanel()
  }

  bosiActive() {
    if (this.libraryActive()) return true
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
    if (item.data?.action === 'openBosiLibrary') return this.libraryActive()
    const link = item.link
    if (!link || item.data?.action === 'openAssistantSettings' || this.isExternalLink(item)) {
      return false
    }

    const currentUrl = normalizeMenuPath(this.currentUrl())
    if (isNewBosiTaskMenuItem(item)) {
      return !this.libraryActive() && (currentUrl === '/chat/bosi/c' || currentUrl.startsWith('/chat/bosi/c/'))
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
      item.data?.action === 'openAssistantSettings' ||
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
    if (isNewBosiTaskMenuItem(item) || getWorkspaceModuleSection(item) || item.data?.action) {
      this.onMenuClick(event, item)
      return
    }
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
    if (item.data?.action === 'openBosiLibrary') {
      event.preventDefault()
      if (this.assistants()?.bosiLibrary()) {
        void this.#views
          .openMenu(this.assistants()?.boundXpert()?.id, { viewKey: ASSISTANT_LIBRARY_VIEW }, ['/chat/bosi/c'], 'root')
          .then(() => this.clicked.emit())
      }
      return
    }
    if (item.data?.action === 'openAssistantSettings') {
      event.preventDefault()
      this.openSettings()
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

  private openSettings() {
    this.clicked.emit()
    void this.settings.openBoundAssistant(this.viewContainerRef)
  }

  navigateToWorkspaceModule(section: CloudWorkspaceModuleSection) {
    if (section === 'settings') {
      this.openSettings()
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
    if (item.data?.action === 'openAssistantSettings') {
      event.preventDefault()
      this.openSettings()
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
    if (item.data?.action === 'openBosiLibrary') return 'XP.WorkspaceFiles.Title'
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
