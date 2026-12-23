import { ACTIVITY_VIEW_KEY, ActivityCenterService } from '../../@core/services/activity-center.service'
import { SidebarSearchResultsComponent } from './search/sidebar-search-results.component'
import { WorkbenchViewNavigation } from '../../@core/services/workbench-view-navigation.service'
import { injectWorkbenchPermissions } from '../chat/bosi/conversation-detail/chatkit/views'
import { injectWorkbenchMenu, openAssistantView, workbenchTarget } from './cloud-sidebar-workbench'
import { CloudSidebarGroupsComponent } from './cloud-sidebar-groups.component'
import { CloudSidebarPanelTriggerDirective } from './cloud-sidebar-panel-trigger.directive'
import {
  ASSISTANT_SETTINGS_VIEW,
  assistantMenuItems,
  isLibraryView,
  AssistantMenuItem,
  AssistantConversationState,
  EMPTY_ASSISTANT_MENU_STATE,
  EMPTY_ASSISTANT_CONVERSATION_STATE
} from './cloud-sidebar-assistant-content'
import { AssistantProfileDirective } from '@cloud/app/@shared/xpert/assistant-profile/assistant-profile.directive'
import { CommonModule } from '@angular/common'
import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop'
import {
  DestroyRef,
  ElementRef,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild
} from '@angular/core'
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop'
import { NavigationEnd, Router } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { ZardIconComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'
import { AGENT_WORKBENCH_SLOT } from '@xpert-ai/contracts'
import { combineLatest, debounceTime, forkJoin, merge, of } from 'rxjs'
import { catchError, distinctUntilChanged, filter, map, startWith, switchMap } from 'rxjs/operators'
import {
  AIPermissionsEnum,
  AiFeatureEnum,
  AssistantBindingScope,
  AssistantBindingService,
  AssistantCode,
  ChatConversationService,
  IChatConversation,
  IChatConversationUnreadXpertSummary,
  IAssistantBinding,
  IXpert,
  RequestScopeLevel,
  ScopeService,
  Store,
  XpertAPIService,
  ViewExtensionApiService
} from '../../@core'
import { EmojiAvatarComponent } from '../../@shared/avatar/emoji-avatar/avatar.component'
import { IconComponent } from '../../@shared/avatar/icon/icon.component'
import { groupConversations } from '../../xpert/types'
import { getAssistantRegistryItem } from '../assistant/assistant.registry'
import {
  ALL_ASSISTANT_CATEGORY,
  filterAssistantXperts,
  getAssistantBusinessArea,
  getAssistantBusinessAreaInitial,
  getAssistantBusinessAreaName,
  getAssistantCategories,
  getAssistantDescription,
  getAssistantLabel,
  getAssistantName,
  getAssistantRouteId,
  isAssistantRouteActive,
  normalizeAssistantXperts,
  normalizeChatPath,
  normalizeUnreadSummaries,
  mergeConversations,
  orderAssistantXperts,
  readAssistantOrder,
  readViewKey,
  viewKeysMatch,
  writeAssistantOrder
} from './cloud-sidebar-assistants.utils'

import { SidebarConversationArchiveButtonComponent } from './conversation-archive.component'
import { CloudSidebarConversationComponent } from './cloud-sidebar-conversation.component'
import {
  CloudSidebarAssistantWorkspaceComponent,
  SidebarAssistantWorkspaces
} from './cloud-sidebar-assistant-workspace.component'

export { formatConversationUpdatedAt } from './cloud-sidebar-assistants.utils'

export type CloudSidebarAssistantState = {
  items: IXpert[]
  binding: IAssistantBinding | null
  organizationId: string | null
}

export type CloudSidebarAssistantsMode = 'list' | 'current-card'

const EMPTY_ASSISTANT_STATE: CloudSidebarAssistantState = {
  items: [],
  binding: null,
  organizationId: null
}

const DEFAULT_VISIBLE_ASSISTANT_COUNT = 5
const ASSISTANT_ORDER_STORAGE_KEY = 'xpert.cloud-sidebar.assistant-order'
const SYSTEM_ASSISTANT_SCOPE_CODE = AssistantCode.CHAT_COMMON
const BOSI_SETUP_URL = '/chat/bosi'
const ASSISTANT_CONVERSATION_PAGE_SIZE = 10

@Component({
  standalone: true,
  selector: 'xp-cloud-sidebar-assistants',
  templateUrl: './cloud-sidebar-assistants.component.html',
  styleUrl: './cloud-sidebar-assistants.component.scss',
  providers: [SidebarAssistantWorkspaces],
  imports: [
    SidebarSearchResultsComponent,
    CloudSidebarGroupsComponent,
    CloudSidebarPanelTriggerDirective,
    AssistantProfileDirective,
    CommonModule,
    DragDropModule,
    TranslateModule,
    EmojiAvatarComponent,
    IconComponent,
    ZardIconComponent,
    CloudSidebarConversationComponent,
    SidebarConversationArchiveButtonComponent,
    CloudSidebarAssistantWorkspaceComponent,
    ...ZardTooltipImports
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CloudSidebarAssistantsComponent {
  readonly collapsed = input(false)
  readonly enabled = input(true)
  readonly mode = input<CloudSidebarAssistantsMode>('list')
  readonly embedded = input(false)
  readonly recentProjects = input<readonly { id?: string; name: string }[]>([])

  readonly expanded = signal(true)
  readonly moreExpanded = signal(false)
  readonly expandedAssistantId = signal<string | null>(null)
  readonly #menuAssistantId = signal<string | null>(null)
  readonly assistantConversations = signal<Record<string, AssistantConversationState>>({})
  readonly workspaces = inject(SidebarAssistantWorkspaces)
  readonly searchOpen = signal(false)
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('assistantSearch')
  readonly query = signal('')
  readonly searchQuery = toSignal(toObservable(this.query).pipe(debounceTime(300)), { initialValue: '' })
  readonly category = signal(ALL_ASSISTANT_CATEGORY)
  readonly businessAreaFilter = signal<{ id: string; name: string } | null>(null)

  readonly #assistantBindingService = inject(AssistantBindingService)
  readonly #conversationService = inject(ChatConversationService)
  readonly #destroyRef = inject(DestroyRef)
  readonly #router = inject(Router)
  readonly #views = inject(WorkbenchViewNavigation)
  readonly #scopeService = inject(ScopeService)
  readonly #store = inject(Store)
  readonly #viewExtensionApi = inject(ViewExtensionApiService, { optional: true })
  readonly #xpertAPI = inject(XpertAPIService)
  private readonly rolePermissions = injectWorkbenchPermissions()
  readonly #bosiDefinition = getAssistantRegistryItem(AssistantCode.BOSI)
  readonly organizationId = toSignal(this.#store.selectOrganizationId(), {
    initialValue: this.#store.organizationId ?? null
  })
  readonly selectedWorkspace = toSignal(this.#store.selectedWorkspace$, { initialValue: null })
  readonly featureContextHydrated = toSignal(this.#store.featureContextHydrated$, {
    initialValue: this.#store.featureContextHydrated
  })
  readonly activeScope = this.#scopeService.activeScope
  readonly currentUrl = toSignal(
    this.#router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      startWith(null),
      map(() => normalizeChatPath(this.#router.url)),
      distinctUntilChanged()
    ),
    { initialValue: normalizeChatPath(this.#router.url) }
  )
  readonly currentViewKey = toSignal(
    this.#router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      startWith(null),
      map(() => readViewKey(this.#router)),
      distinctUntilChanged()
    ),
    { initialValue: readViewKey(this.#router) }
  )
  readonly isCurrentCardMode = computed(() => this.mode() === 'current-card')
  readonly request = computed(
    () => {
      const mode = this.mode()
      const activeScope = this.activeScope()
      const organizationId = this.organizationId()
      const isTenantScope = activeScope.level === RequestScopeLevel.TENANT
      const isOrganizationScope = activeScope.level === RequestScopeLevel.ORGANIZATION
      const hasRenderableScope =
        mode === 'current-card'
          ? isOrganizationScope && !!organizationId
          : isTenantScope || (isOrganizationScope && !!organizationId)
      const featureKeys =
        mode === 'current-card'
          ? (this.#bosiDefinition?.featureKeys ?? [AiFeatureEnum.FEATURE_XPERT, AiFeatureEnum.FEATURE_XPERT_BOSI])
          : [AiFeatureEnum.FEATURE_XPERT]
      const enabled =
        this.enabled() &&
        hasRenderableScope &&
        this.featureContextHydrated() &&
        featureKeys.every((featureKey) => this.#store.hasFeatureEnabled(featureKey))

      return {
        organizationId,
        scopeLevel: activeScope.level,
        mode,
        enabled
      }
    },
    {
      equal: (previous, current) =>
        previous.organizationId === current.organizationId &&
        previous.scopeLevel === current.scopeLevel &&
        previous.mode === current.mode &&
        previous.enabled === current.enabled
    }
  )
  readonly #assistantOrder = signal<string[]>([])
  readonly #assistantOrderStorageKey = computed(() => {
    const request = this.request()
    const userId = this.#store.user?.id ?? this.#store.userId ?? 'anonymous'
    const scopeId = request.organizationId ?? request.scopeLevel

    return `${ASSISTANT_ORDER_STORAGE_KEY}:${userId}:${request.scopeLevel}:${scopeId}`
  })
  readonly #loadAssistantOrderEffect = effect(() => {
    this.#assistantOrder.set(readAssistantOrder(this.#assistantOrderStorageKey()))
  })
  readonly state = toSignal(
    toObservable(this.request).pipe(
      switchMap(({ enabled, scopeLevel, organizationId }) => {
        if (!enabled) {
          return of(EMPTY_ASSISTANT_STATE)
        }

        const isTenantListScope = scopeLevel === RequestScopeLevel.TENANT

        return merge(
          this.#xpertAPI.onRefresh(),
          this.#assistantBindingService.changes$.pipe(
            filter((event) => event.code === AssistantCode.BOSI && event.scope === AssistantBindingScope.USER)
          )
        ).pipe(
          switchMap(() => {
            const binding$ = isTenantListScope
              ? of(null)
              : this.#assistantBindingService
                  .get(AssistantCode.BOSI, AssistantBindingScope.USER)
                  .pipe(catchError(() => of(null)))

            const items$ = isTenantListScope
              ? this.#assistantBindingService
                  .getAvailableXperts(AssistantBindingScope.TENANT, SYSTEM_ASSISTANT_SCOPE_CODE)
                  .pipe(catchError(() => of([] as IXpert[])))
              : this.#assistantBindingService
                  .getAvailableXperts(AssistantBindingScope.USER, AssistantCode.BOSI)
                  .pipe(catchError(() => of([] as IXpert[])))

            return forkJoin({
              binding: binding$,
              items: items$
            }).pipe(
              map(
                ({ binding, items }) =>
                  ({
                    binding,
                    organizationId,
                    items: normalizeAssistantXperts(items)
                  }) satisfies CloudSidebarAssistantState
              ),
              catchError(() => of(EMPTY_ASSISTANT_STATE))
            )
          }),
          startWith(EMPTY_ASSISTANT_STATE)
        )
      })
    ),
    { initialValue: EMPTY_ASSISTANT_STATE }
  )
  readonly xperts = computed(() => this.state().items)
  readonly binding = computed(() => this.state().binding)
  readonly boundXpert = computed(() => {
    const assistantId = this.binding()?.assistantId?.trim()
    if (
      !assistantId ||
      this.binding()?.enabled === false ||
      !this.request().enabled ||
      this.request().scopeLevel !== RequestScopeLevel.ORGANIZATION ||
      this.state().organizationId !== this.organizationId()
    ) {
      return null
    }

    return this.xperts().find((xpert) => xpert.id === assistantId) ?? null
  })
  readonly isBosiConfigured = computed(() => !!this.boundXpert())
  readonly #bosiPanelRequested = signal(false)
  readonly #bosiMenu = injectWorkbenchMenu({
    assistant: () => (this.#bosiPanelRequested() ? this.boundXpert() : null),
    bosi: true,
    url: this.currentUrl,
    permissions: this.rolePermissions
  })
  readonly #assistantMenu = injectWorkbenchMenu({
    assistant: () => this.listXperts().find((item) => item.id === this.#menuAssistantId()) ?? null,
    bosi: false,
    url: this.currentUrl,
    permissions: this.rolePermissions
  })
  readonly bosiViews = this.#bosiMenu.state

  activateBosiPanel() {
    this.#bosiPanelRequested.set(true)
    if (this.bosiViews().error) this.#bosiMenu.retry()
  }

  openBosiView(key: string) {
    const bosi = this.boundXpert()
    const target = this.#bosiMenu.target()
    if (!bosi || !target || !this.bosiViews().items.some((item) => item.viewKey === key)) return
    return openAssistantView(this.#router, bosi, true, key, target.projectId)
  }

  readonly #projectTitle = toSignal(inject(TranslateService).stream('XP.MENU.Project'))
  libraryProjectLabel(viewKey: string | undefined, bosi = false) {
    if (!isLibraryView(viewKey)) return null
    const id = (bosi ? this.#bosiMenu : this.#assistantMenu).target()?.projectId
    if (!id) return null
    const label = this.#projectTitle()
    return (
      this.recentProjects().find((project) => project.id === id)?.name || (typeof label === 'string' ? label : null)
    )
  }

  readonly #sharingTitle = toSignal(inject(TranslateService).stream('XP.Sharing.Title'))
  readonly #libraryTitle = toSignal(inject(TranslateService).stream('XP.WorkspaceFiles.Title'))
  readonly listXperts = computed(() => {
    const boundId = this.boundXpert()?.id
    const items = this.xperts().filter((xpert) => xpert.id !== boundId)

    return orderAssistantXperts(items, this.#assistantOrder())
  })
  private readonly workspaceId = computed(() => this.workspaces.selected()?.id)
  readonly workspaceXperts = computed(() => {
    const id = this.workspaceId()
    return id ? this.listXperts().filter((item) => item.workspaceId === id) : this.listXperts()
  })
  readonly categories = computed(() => getAssistantCategories(this.workspaceXperts()))
  readonly showCategoryFilters = computed(() => this.categories().length > 2)
  readonly activeCategory = computed(() => {
    if (!this.showCategoryFilters()) {
      return ALL_ASSISTANT_CATEGORY
    }

    const category = this.category()
    return this.categories().some((item) => item.value === category) ? category : ALL_ASSISTANT_CATEGORY
  })
  readonly activeBusinessAreaFilter = computed(() => {
    const filter = this.businessAreaFilter()
    if (!filter) {
      return null
    }

    for (const xpert of this.workspaceXperts()) {
      const businessArea = getAssistantBusinessArea(xpert)
      if (businessArea?.id === filter.id) {
        return businessArea
      }
    }

    return null
  })
  readonly filteredXperts = computed(() => {
    const items = filterAssistantXperts(this.workspaceXperts(), this.searchQuery(), this.activeCategory())
    const businessAreaId = this.activeBusinessAreaFilter()?.id

    return businessAreaId ? items.filter((xpert) => getAssistantBusinessArea(xpert)?.id === businessAreaId) : items
  })
  readonly hasAssistantFilter = computed(
    () =>
      !!this.searchQuery().trim() ||
      this.activeCategory() !== ALL_ASSISTANT_CATEGORY ||
      !!this.activeBusinessAreaFilter()
  )
  readonly showGroups = computed(
    () =>
      this.request().scopeLevel === RequestScopeLevel.ORGANIZATION &&
      !this.workspaceId() &&
      !this.activeBusinessAreaFilter()
  )
  readonly visibleXperts = computed(() => {
    const items = this.filteredXperts()
    return this.hasAssistantFilter() || this.moreExpanded() ? items : items.slice(0, DEFAULT_VISIBLE_ASSISTANT_COUNT)
  })
  readonly hiddenAssistantCount = computed(() => {
    if (this.hasAssistantFilter()) {
      return 0
    }

    return Math.max(this.filteredXperts().length - DEFAULT_VISIBLE_ASSISTANT_COUNT, 0)
  })
  readonly unreadXpertIdsRequest = computed(() => {
    if (this.isCurrentCardMode()) {
      return ''
    }

    const ids = this.listXperts()
      .map((xpert) => xpert.id)
      .filter((id): id is string => typeof id === 'string' && !!id.trim())

    return Array.from(new Set(ids.map((id) => id.trim()))).join('\n')
  })
  readonly unreadSummaries = toSignal(
    combineLatest([toObservable(this.request), toObservable(this.unreadXpertIdsRequest)]).pipe(
      switchMap(([request, xpertIdsRequest]) => {
        const xpertIds = xpertIdsRequest ? xpertIdsRequest.split('\n') : []
        if (!request.enabled || xpertIds.length === 0) {
          return of([])
        }

        return this.#conversationService.watchUnreadByXperts(xpertIds).pipe(startWith([]))
      })
    ),
    { initialValue: [] }
  )
  readonly unreadSummaryList = computed(() => normalizeUnreadSummaries(this.unreadSummaries()))
  readonly unreadXpertIds = computed(
    () =>
      new Set(
        this.unreadSummaryList()
          .filter((summary) => summary.unreadMessages > 0)
          .map((summary) => summary.xpertId)
      )
  )
  readonly conversationSummaryByXpertId = computed(() => {
    const entries = this.unreadSummaryList().map((summary) => [summary.xpertId, summary] as const)

    return new Map<string, IChatConversationUnreadXpertSummary>(entries)
  })
  readonly unreadSummaryByXpertId = computed(() => {
    const entries = this.unreadSummaryList()
      .filter((summary) => summary.unreadMessages > 0)
      .map((summary) => [summary.xpertId, summary] as const)

    return new Map<string, IChatConversationUnreadXpertSummary>(entries)
  })
  readonly shouldRender = computed(() => this.request().enabled)

  constructor() {
    effect(() => this.searchInput()?.nativeElement.focus())
    effect(() => {
      this.workspaceId()
      this.businessAreaFilter.set(null)
      this.category.set(ALL_ASSISTANT_CATEGORY)
      this.moreExpanded.set(false)
    })
    effect(() => {
      if (this.collapsed()) {
        this.query.set('')
        this.searchOpen.set(false)
      }
    })
    effect(() => {
      this.request()
      this.#menuAssistantId.set(null)
      this.assistantConversations.set({})
      this.expandedAssistantId.set(null)
    })
    effect((cleanup) => {
      const host = this.boundXpert()?.id
      if (host) cleanup(this.activity.bindPortraits(host, this.xperts()))
    })
    this.#conversationService.sidebarRefresh$.pipe(takeUntilDestroyed()).subscribe(({ xpertId }) => {
      const xpert = this.listXperts().find((item) => item.id === xpertId)
      if (!xpert || !this.assistantConversations()[xpertId]?.loaded) return
      this.updateAssistantConversations(xpertId, { ...EMPTY_ASSISTANT_CONVERSATION_STATE })
      this.loadAssistantConversations(xpert)
    })
  }

  openBosi(event: Event) {
    event.stopPropagation()
    const boundXpert = this.boundXpert()
    if (!boundXpert) {
      this.openBosiSetup()
      return
    }

    const routeId = getAssistantRouteId(boundXpert)
    if (!routeId) {
      return
    }

    const unreadThreadId = this.getLatestUnreadThreadId(boundXpert.id)
    void this.#router.navigate(unreadThreadId ? ['/chat/x', routeId, 'c', unreadThreadId] : ['/chat/x', routeId, 'c'])
  }

  startBosiConversation(event: Event) {
    event.stopPropagation()
    if (!this.isBosiConfigured()) {
      this.openBosiSetup()
      return
    }

    void this.#router.navigate(['/chat/bosi', 'c'])
  }

  openBosiOverview(event: Event) {
    event.stopPropagation()
    if (!this.isBosiConfigured()) {
      this.openBosiSetup()
      return
    }

    void this.#router.navigateByUrl('/chat/bosi')
  }

  private openBosiSetup() {
    void this.#router.navigateByUrl(BOSI_SETUP_URL)
  }

  openAssistant(event: Event, xpert: IXpert) {
    event.stopPropagation()
    const routeId = getAssistantRouteId(xpert)
    if (!routeId) {
      return
    }

    const unreadThreadId = this.getLatestUnreadThreadId(xpert.id)
    void this.#router.navigate(unreadThreadId ? ['/chat/x', routeId, 'c', unreadThreadId] : ['/chat/x', routeId, 'c'])
  }

  availableAssistant(xpert: IXpert) {
    return this.listXperts().some((item) => item.id === xpert.id)
  }

  activateAssistantPanel(xpert: IXpert) {
    this.loadAssistantMenu(xpert)
    this.loadAssistantConversations(xpert)
  }

  filteredAssistantViews(xpert: IXpert, query: string) {
    const sharing = this.#sharingTitle()
    const title = this.#libraryTitle()
    return this.assistantMenuState(xpert)
      .items.flatMap((item): AssistantMenuItem[] =>
        item.canShare && typeof sharing === 'string' ? [item, { ...item, section: 'sharing', title: sharing }] : [item]
      )
      .map((item) =>
        isLibraryView(item.viewKey) && typeof title === 'string' && title !== 'XP.WorkspaceFiles.Title'
          ? { ...item, title }
          : item
      )
      .filter((item) => !query.trim() || item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  }

  directoryAssistants(query: string) {
    return filterAssistantXperts(this.filteredXperts(), query, ALL_ASSISTANT_CATEGORY)
  }

  startAssistantConversation(event: Event, xpert: IXpert) {
    event.stopPropagation()
    const routeId = getAssistantRouteId(xpert)
    if (routeId) void this.#router.navigate(['/chat/x', routeId, 'c'], { queryParams: { view: null } })
  }

  toggleAssistantExpanded(event: Event, xpert: IXpert) {
    event.stopPropagation()
    const assistantId = xpert.id?.trim()
    if (!assistantId) {
      return
    }

    if (this.expandedAssistantId() === assistantId) {
      this.expandedAssistantId.set(null)
      return
    }

    this.expandedAssistantId.set(assistantId)
    this.loadAssistantMenu(xpert)
    this.loadAssistantConversations(xpert)
  }

  isAssistantExpanded(xpert: IXpert) {
    return !!xpert.id && this.expandedAssistantId() === xpert.id
  }

  assistantMenuId(xpert: IXpert) {
    return `cloud-sidebar-assistant-menu-${xpert.id || 'unknown'}`
  }

  assistantMenuState(xpert: Pick<IXpert, 'id'>) {
    if (xpert.id && xpert.id === this.boundXpert()?.id) return this.bosiViews()
    return xpert.id && xpert.id === this.#assistantMenu.target()?.assistantId
      ? this.#assistantMenu.state()
      : EMPTY_ASSISTANT_MENU_STATE
  }

  assistantConversationState(xpert: Pick<IXpert, 'id'>) {
    return xpert.id
      ? (this.assistantConversations()[xpert.id] ?? EMPTY_ASSISTANT_CONVERSATION_STATE)
      : EMPTY_ASSISTANT_CONVERSATION_STATE
  }

  assistantConversationGroups(xpert: IXpert, query = '') {
    const items = this.assistantConversationState(xpert).items.filter(
      (item) => !query.trim() || item.title?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    )
    const pinned = items.filter((item) => item.sidebar?.pinned)
    return [
      ...(pinned.length ? [{ name: 'Pinned', values: pinned }] : []),
      ...groupConversations(items.filter((item) => !item.sidebar?.pinned))
    ]
  }

  canLoadEarlierConversations(xpert: IXpert) {
    const state = this.assistantConversationState(xpert)
    return state.loaded && !state.loading && state.items.length < state.total
  }

  assistantConversationRoute(xpert: IXpert, conversation: IChatConversation) {
    return ['/chat/x', getAssistantRouteId(xpert), 'c', conversation.threadId]
  }

  openAssistantConversation(event: Event, xpert: IXpert, conversation: IChatConversation) {
    event.stopPropagation()
    const routeId = getAssistantRouteId(xpert)
    const threadId = conversation.threadId?.trim()
    if (!routeId || !threadId) {
      return
    }

    void this.#router.navigate(['/chat/x', routeId, 'c', threadId], {
      queryParamsHandling: 'preserve'
    })
  }

  isAssistantConversationActive(xpert: IXpert, conversation: IChatConversation) {
    const routeId = getAssistantRouteId(xpert)
    const threadId = conversation.threadId?.trim()
    if (!routeId || !threadId) {
      return false
    }

    return this.currentUrl() === `/chat/x/${encodeURIComponent(routeId)}/c/${encodeURIComponent(threadId)}`
  }

  loadEarlierConversations(event: Event, xpert: IXpert) {
    event.stopPropagation()
    this.loadAssistantConversations(xpert, true)
  }

  openAssistantMenuItem(event: Event, xpert: IXpert, item: AssistantMenuItem) {
    event.stopPropagation()
    const menu = this.#assistantMenu
    const target = menu.target()
    if (
      !target ||
      xpert.id !== target.assistantId ||
      !menu.state().items.some((view) => view.viewKey === item.viewKey && (!item.section || view.canShare))
    )
      return
    void openAssistantView(this.#router, xpert, false, item.viewKey, target.projectId, item.section)
  }

  openAssistantSettings(event: Event, xpert: IXpert) {
    event.stopPropagation()
    const api = this.#viewExtensionApi
    const assistantId = xpert.id
    if (!api || !assistantId || !this.canEditAssistant(xpert)) return
    const request = this.request()
    const url = this.#router.url
    api
      .getSlotViews('agent', assistantId, AGENT_WORKBENCH_SLOT)
      .pipe(
        takeUntilDestroyed(this.#destroyRef),
        catchError(() => of([]))
      )
      .subscribe((views) => {
        if (request !== this.request() || url !== this.#router.url || !this.availableAssistant(xpert)) return
        const settings = assistantMenuItems(views, null, 'en').find((item) => item.viewKey === ASSISTANT_SETTINGS_VIEW)
        if (settings)
          void openAssistantView(
            this.#router,
            xpert,
            false,
            settings.viewKey,
            workbenchTarget(url, xpert, false, null)?.projectId ?? null
          )
      })
  }

  openCreateDigitalExpert(event: Event) {
    event.stopPropagation()
    if (!this.canCreateDigitalExpert()) return
    const workspaceId = (this.workspaces.selected() ?? this.selectedWorkspace())?.id?.trim()

    void this.#router.navigate(workspaceId ? ['/xpert/w', workspaceId, 'xperts'] : ['/xpert/w'])
  }

  isActive(xpert: IXpert) {
    return isAssistantRouteActive(this.currentUrl(), xpert)
  }

  isAssistantMenuItemActive(xpert: IXpert, item: AssistantMenuItem) {
    const key = this.currentViewKey()
    if (
      item.viewKey === ASSISTANT_SETTINGS_VIEW &&
      !!item.section !== (this.#router.parseUrl(this.currentUrl()).queryParams.viewSelection === 'sharing')
    )
      return false
    return (
      this.isActive(xpert) && (viewKeysMatch(item.viewKey, key) || (isLibraryView(item.viewKey) && isLibraryView(key)))
    )
  }

  hasAssistantUnread(xpert: IXpert) {
    return this.hasUnread(xpert.id)
  }

  canEditAssistant(xpert: IXpert | null | undefined) {
    if (!xpert?.id || !this.hasXpertEditPermission()) {
      return false
    }

    const capabilities = xpert.workspace?.capabilities
    if (capabilities) {
      return capabilities.canWrite || capabilities.canManage
    }

    const currentUserId = this.#store.user?.id ?? this.#store.userId
    if (currentUserId && (xpert.createdById === currentUserId || xpert.workspace?.ownerId === currentUserId)) {
      return true
    }

    return !xpert.workspaceId
  }

  canCreateDigitalExpert() {
    const workspace = this.workspaces.selected()
    return this.hasXpertEditPermission() && (!workspace || workspace.capabilities?.canWrite === true)
  }

  bosiLabel() {
    const boundXpert = this.boundXpert()
    return getAssistantLabel(boundXpert ?? {}) || this.#bosiDefinition?.defaultLabel || 'Bosi'
  }

  currentAssistantLabel() {
    return this.bosiLabel()
  }

  currentAssistantAvatar() {
    return this.bosiAvatar()
  }

  bosiDescription() {
    const boundXpert = this.boundXpert()
    if (boundXpert) {
      return getAssistantDescription(boundXpert)
    }

    return this.#bosiDefinition?.defaultDescription || 'Configure your personal assistant.'
  }

  bosiAvatar() {
    return this.boundXpert()?.avatar ?? null
  }

  assistantLabel(xpert: IXpert) {
    return getAssistantLabel(xpert)
  }

  readonly activity = inject(ActivityCenterService)
  openAssistantActivity(event: Event, xpert: IXpert) {
    event.stopPropagation()
    const routeId = getAssistantRouteId(xpert)
    if (!routeId || !this.availableAssistant(xpert) || !this.activity.badges()?.counts?.[xpert.id]) return
    void this.#views.openMenu(xpert.id, { viewKey: ACTIVITY_VIEW_KEY }, ['/chat/x', routeId, 'c'])
  }

  hasAssistantRunning(xpert: IXpert) {
    const summary = this.conversationSummaryByXpertId().get(xpert.id)
    return summary?.hasActiveRuns ?? ['busy', 'pausing'].includes(summary?.latestConversationStatus)
  }

  isAssistantConversationRunning(xpert: IXpert, conversation: IChatConversation) {
    const summary = this.conversationSummaryByXpertId().get(xpert.id)
    if (summary?.runningThreads) {
      return summary.runningThreads.some((thread) => thread.threadId === conversation.threadId)
    }
    const status =
      summary?.latestConversationThreadId === conversation.threadId
        ? summary.latestConversationStatus
        : conversation.status
    return ['busy', 'pausing'].includes(status)
  }

  assistantName(xpert: IXpert) {
    return getAssistantName(xpert)
  }

  assistantBusinessAreaName(xpert: IXpert) {
    return getAssistantBusinessAreaName(xpert)
  }

  assistantBusinessAreaInitial(xpert: IXpert) {
    return getAssistantBusinessAreaInitial(getAssistantBusinessAreaName(xpert))
  }

  canFilterByAssistantBusinessArea(xpert: IXpert) {
    return !!getAssistantBusinessArea(xpert)
  }

  isBusinessAreaFilterActive(xpert: IXpert) {
    const businessArea = getAssistantBusinessArea(xpert)
    return !!businessArea && businessArea.id === this.activeBusinessAreaFilter()?.id
  }

  filterByAssistantBusinessArea(event: Event, xpert: IXpert) {
    event.preventDefault()
    event.stopPropagation()
    const businessArea = getAssistantBusinessArea(xpert)
    if (!businessArea) {
      return
    }

    this.businessAreaFilter.set(businessArea)
    this.moreExpanded.set(false)
  }

  clearBusinessAreaFilter(event: Event) {
    event.preventDefault()
    event.stopPropagation()
    this.businessAreaFilter.set(null)
  }

  assistantDescription(xpert: IXpert) {
    return this.getLatestConversationTitle(xpert.id) || getAssistantDescription(xpert)
  }

  toggleSearch(trigger: HTMLButtonElement) {
    this.searchOpen.update((open) => !open)
    this.query.set('')
    if (!this.searchOpen()) trigger.focus()
  }

  updateQuery(event: Event) {
    this.query.set((event.target as HTMLInputElement | null)?.value ?? '')
  }

  toggleExpanded() {
    this.expanded.update((expanded) => !expanded)
  }

  loadAssistantMenu(xpert: IXpert) {
    this.#menuAssistantId.set(xpert.id ?? null)
    if (this.#assistantMenu.state().error) this.#assistantMenu.retry()
  }

  private loadAssistantConversations(xpert: IXpert, append = false) {
    const assistantId = xpert.id?.trim()
    if (!assistantId) {
      return
    }

    const current = this.assistantConversations()[assistantId] ?? EMPTY_ASSISTANT_CONVERSATION_STATE
    if (
      current.loading ||
      (!append && current.loaded) ||
      (append && current.loaded && current.items.length >= current.total)
    ) {
      return
    }

    this.updateAssistantConversations(assistantId, {
      ...current,
      loading: true,
      error: false
    })

    const request = this.request()
    this.#conversationService
      .getSidebarConversations(assistantId, ASSISTANT_CONVERSATION_PAGE_SIZE, append ? current.items.length : 0)
      .pipe(
        takeUntilDestroyed(this.#destroyRef),
        catchError(() => of(null as { items: IChatConversation[]; total: number } | null))
      )
      .subscribe((result) => {
        if (this.request() !== request) return
        if (!result) {
          this.updateAssistantConversations(assistantId, {
            ...current,
            loading: false,
            error: true
          })
          return
        }

        const incoming = (result.items ?? []).filter((conversation) => !!conversation?.threadId?.trim())
        const items = mergeConversations(append ? current.items : [], incoming)
        this.updateAssistantConversations(assistantId, {
          loading: false,
          loaded: true,
          items,
          total: Math.max(Number(result.total) || 0, items.length),
          error: false
        })
      })
  }

  private updateAssistantConversations(assistantId: string, state: AssistantConversationState) {
    this.assistantConversations.update((conversations) => ({
      ...conversations,
      [assistantId]: state
    }))
  }

  toggleMore(event: Event) {
    event.stopPropagation()
    this.moreExpanded.update((expanded) => !expanded)
  }

  selectCategory(category: string) {
    this.category.set(category)
  }

  dropAssistant(event: CdkDragDrop<IXpert[]>) {
    this.reorderAssistants(event.previousIndex, event.currentIndex, event.container.data)
  }

  reorderAssistants(previousIndex: number, currentIndex: number, visibleItems = this.visibleXperts()) {
    if (
      previousIndex === currentIndex ||
      previousIndex < 0 ||
      currentIndex < 0 ||
      previousIndex >= visibleItems.length ||
      currentIndex >= visibleItems.length
    ) {
      return
    }

    const reorderedVisibleItems = [...visibleItems]
    moveItemInArray(reorderedVisibleItems, previousIndex, currentIndex)

    const visibleIds = new Set(reorderedVisibleItems.map((item) => item.id))
    let index = 0
    // A filtered drag changes only the positions occupied by the visible assistants.
    const orderedIds = this.listXperts()
      .map((item) => (visibleIds.has(item.id) ? reorderedVisibleItems[index++].id : item.id))
      .filter((id): id is string => typeof id === 'string' && !!id.trim())

    this.#assistantOrder.set(orderedIds)
    writeAssistantOrder(this.#assistantOrderStorageKey(), orderedIds)
  }

  trackAssistant(index: number, xpert: IXpert) {
    return xpert.id || xpert.slug || index
  }

  private hasUnread(xpertId: string | null | undefined) {
    return typeof xpertId === 'string' && this.unreadXpertIds().has(xpertId)
  }

  private getLatestUnreadThreadId(xpertId: string | null | undefined) {
    if (typeof xpertId !== 'string' || !xpertId.trim()) {
      return null
    }

    const summary = this.unreadSummaryByXpertId().get(xpertId)
    const threadId = summary?.latestUnreadThreadId?.trim()
    return summary && summary.unreadMessages > 0 && threadId ? threadId : null
  }

  private getLatestConversationTitle(xpertId: string | null | undefined) {
    if (typeof xpertId !== 'string' || !xpertId.trim()) {
      return null
    }

    const title = this.conversationSummaryByXpertId().get(xpertId)?.latestConversationTitle?.trim()
    return title || null
  }

  private hasXpertEditPermission() {
    this.rolePermissions()
    return this.#store.hasPermission(AIPermissionsEnum.XPERT_EDIT)
  }
}
