import { OrganizationEntryOnboardingService } from '../@core/services/organization-entry-onboarding.service'
import {
  deferredOrganizationEntryTasks,
  entryOnboardingReturnUrl,
  nextOrganizationEntryTask
} from '../@core/services/organization-entry-onboarding'
import { applicationSetupTarget } from '../@core/routing/application-setup-target'
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  OnInit,
  Renderer2,
  inject,
  linkedSignal,
  signal,
  viewChild
} from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import {
  Event,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  RouterEvent,
  RouterOutlet
} from '@angular/router'
import {
  type ActiveScope,
  CurrentUserHydrationService,
  CURRENT_USER_BOOTSTRAP_RELATIONS,
  CURRENT_USER_BOOTSTRAP_SELECT,
  injectUserPreferences,
  UsersService
} from '@cloud/app/@core/state'
import { TranslateService } from '@ngx-translate/core'
import { NGXLogger } from 'ngx-logger'
import { NgxPermissionsService, NgxRolesService } from 'ngx-permissions'
import { combineLatestWith, firstValueFrom } from 'rxjs'
import { filter, map, startWith, tap } from 'rxjs/operators'
import {
  AbilityActions,
  AIPermissionsEnum,
  PermissionsEnum,
  AiFeatureEnum,
  EmployeesService,
  IOrganization,
  IRolePermission,
  RequestScopeLevel,
  ScopeService,
  IUser,
  MenuCatalog,
  Store,
  routeAnimations
} from '../@core'
import { WorkbenchPresentationService } from '../@core/services/workbench-presentation.service'
import { AppService } from '../app.service'
import {
  createFeatureEntryOnboardingSteps,
  getAvailableFeatureEntryOnboardingSteps,
  getFeatureEntryOnboardingOpenDelayMs,
  isFeatureEntryOnboardingBlocked,
  isFeatureEntryOnboardingScopeStep,
  isPluginManagementRoute,
  shouldExpandSidebarForEntryOnboarding,
  shouldAdvanceFeatureEntryOnboardingAfterScopeChange
} from './features-onboarding'
import { getFeatureMenus, syncMenuParentStateFromChildren } from './menus'
import { PROJECT_LIST_LINK } from './project/project-navigation'
import { CloudMenuItem } from './sidebar/cloud-sidebar-menu.types'

export const FEATURE_SIDEBAR_WIDTH_STORAGE_KEY = 'xpert.cloud-sidebar.width'
const FEATURE_SIDEBAR_DEFAULT_WIDTH = 256
const FEATURE_SIDEBAR_MIN_WIDTH = 224
const FEATURE_SIDEBAR_MAX_WIDTH = 420

function isWorkspaceRoute(url?: string | null) {
  return /^\/xpert\/w(?:\/|$)/.test(url?.split('?')[0] ?? '')
}

@Component({
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'xp-features',
  providers: [{ provide: PROJECT_LIST_LINK, useFactory: () => inject(FeaturesComponent).projectListLink }],
  templateUrl: './features.component.html',
  styleUrls: ['./features.component.scss'],
  animations: [routeAnimations],
  host: {
    class: 'flex min-w-0 flex-1 h-full max-w-full'
  }
})
export class FeaturesComponent implements OnInit {
  MENU_CATALOG = MenuCatalog
  AbilityActions = AbilityActions
  readonly mainOutlet = viewChild<RouterOutlet>('o')

  readonly #destroyRef = inject(DestroyRef)
  readonly #preferences = injectUserPreferences()
  readonly #rolesService = inject(NgxRolesService)
  readonly #ngxPermissionsService = inject(NgxPermissionsService)
  readonly #usersService = inject(UsersService)
  readonly #currentUserHydrationService = inject(CurrentUserHydrationService)
  readonly #translateService = inject(TranslateService)
  readonly #renderer = inject(Renderer2)
  readonly #router = inject(Router)
  readonly #logger = inject(NGXLogger)
  readonly #appService = inject(AppService)
  readonly #employeeService = inject(EmployeesService)
  readonly #store = inject(Store)
  readonly #scopeService = inject(ScopeService)
  readonly entry = inject(OrganizationEntryOnboardingService)
  readonly entryOnboardingError = signal('')
  #entryCheck: Promise<void> | null = null
  #entryWaitingForDialog = false
  #menuResumeStep: string | null = null
  readonly appService = this.#appService
  readonly activeScope = this.#scopeService.activeScope

  // States
  readonly workbenchImmersive = inject(WorkbenchPresentationService).immersive
  readonly sidebarCollapsed = signal(true)
  readonly sidebarWidth = signal(this.readSidebarWidth())
  readonly sidebarPanelWidth = signal(0)
  readonly sidebarPanelResizing = signal(false)
  readonly sidebarResizing = signal(false)
  readonly sidebarMinWidth = FEATURE_SIDEBAR_MIN_WIDTH
  readonly sidebarMaxWidth = FEATURE_SIDEBAR_MAX_WIDTH
  readonly entryOnboardingOpen = signal(false)
  readonly entryOnboardingCurrent = signal(0)
  readonly entryOnboardingAllSteps = signal(this.createEntryOnboardingSteps())
  readonly entryOnboardingSteps = signal(this.entryOnboardingAllSteps())
  readonly entryOnboardingBlocked = signal(false)
  readonly entryOnboardingCreating = signal(false)
  readonly entryOnboardingManuallyRequested = signal(false)
  readonly entryOnboardingSidebarExpanded = signal(false)
  readonly entryOnboardingScopeKey = signal<string | null>(null)
  readonly entryOnboardingSavedStepKey = signal<string | null>(null)
  readonly entryOnboardingFinishText = computed(() => 'XP.ACTIONS.Done')
  readonly entrySetupPending = computed(() => {
    const context = this.entry.context()
    const bosiEnabled = this.canCreateEntryOnboardingXpert()
    return (
      (isPluginManagementRoute(this.activeRouteUrl()) && !!nextOrganizationEntryTask(context, bosiEnabled)) ||
      deferredOrganizationEntryTasks(context, bosiEnabled).length > 0
    )
  })
  readonly entryOnboardingVisible = computed(
    () => this.entryOnboardingOpen() && !this.entryOnboardingBlocked() && this.entryOnboardingSteps().length > 0
  )
  readonly renderedSidebarCollapsed = computed(() =>
    shouldExpandSidebarForEntryOnboarding(
      this.compactChat() ? !this.chatDrawerOpen() : this.sidebarCollapsed(),
      this.entryOnboardingSidebarExpanded() || this.entryOnboardingVisible()
    )
  )
  readonly activeRouteUrl = signal(this.#router.url)
  readonly pendingRouteUrl = signal<string | null>(null)
  readonly compactChat = computed(() => !!this.isMobile() && /^\/chat(?:[/?#]|$)/.test(this.activeRouteUrl()))
  // A narrow chat keeps its full workspace when opening navigation. Preserve the desktop preference.
  readonly chatDrawerOpen = linkedSignal({
    source: () => (this.compactChat() ? this.activeRouteUrl() : null),
    computation: () => false
  })
  readonly chatDrawerVisible = computed(
    () => this.compactChat() && !this.platformSidebarHidden() && !this.renderedSidebarCollapsed()
  )
  readonly settingsLayout = computed(() => /^\/settings(?:\/|$)/.test(this.activeRouteUrl().split(/[?#]/)[0]))
  readonly hostProvidesProjectDirectory = computed(() => {
    if (window.parent === window) return false
    const url = new URL(this.activeRouteUrl(), window.location.origin)
    return url.pathname.startsWith('/project/') && url.searchParams.get('embed') === '1'
  })
  readonly projectListLink = computed(() => (this.hostProvidesProjectDirectory() ? null : '/project'))
  readonly platformSidebarHidden = computed(
    () => this.workbenchImmersive() || this.settingsLayout() || this.hostProvidesProjectDirectory()
  )
  readonly disableContentRouteAnimations = computed(
    () => isWorkspaceRoute(this.activeRouteUrl()) || isWorkspaceRoute(this.pendingRouteUrl())
  )
  // readonly fixedLayoutSider = attrModel(this.#preferences, 'fixedLayoutSider')
  // readonly isSideMode = computed(() => !!this.fixedLayoutSider())

  isEmployee: boolean
  organization: IOrganization
  user: IUser

  readonly isMobile = this.#appService.isMobile
  get isAuthenticated() {
    return !!this.#store.user
  }
  assetsSearch = ''
  readonly fullscreenIndex$ = toSignal(this.#appService.fullscreenIndex$)
  public readonly isAuthenticated$ = this.#store.user$
  assetsInit = false
  readonly loading = signal(false)

  readonly title = this.#appService.title
  /**
   * @deprecated use Xpert Agent instead
   */
  readonly copilotEnabled$ = signal(false) // toSignal(this.#appService.copilotEnabled$)
  readonly user$ = toSignal(this.#store.user$)

  readonly selectedOrganization$ = this.#store.selectedOrganization$

  /**
  |--------------------------------------------------------------------------
  | Signals
  |--------------------------------------------------------------------------
  */
  readonly menus = signal<CloudMenuItem[]>([])
  #entryOnboardingRefreshHandle: number | null = null
  #entryOnboardingOpenHandle: number | null = null
  #entryOnboardingObserver: MutationObserver | null = null
  #entryOnboardingScopeLevel = this.#scopeService.scopeLevel()
  #sidebarResizePointerId: number | null = null
  #sidebarResizeHandle: HTMLElement | null = null
  #sidebarResizeAbortController: AbortController | null = null
  #sidebarDefaultApplied = false

  constructor() {
    this.#router.events
      .pipe(
        filter((e: Event | RouterEvent): e is RouterEvent => e instanceof RouterEvent),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe((e: RouterEvent) => {
        this.navigationInterceptor(e)
        this.scheduleEntryOnboardingRefresh()
      })

    afterNextRender(() => {
      this.refreshEntryOnboardingState()
      this.observeEntryOnboardingTargets()
    })

    this.#destroyRef.onDestroy(() => {
      this.cancelEntryOnboardingOpen()
      this.stopSidebarResize()
    })
  }

  async ngOnInit() {
    await this._createEntryPoint()

    this.#store.user$
      .pipe(
        filter((user: IUser) => !!user),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe((value) => {
        if (this.#store.hasPermission(PermissionsEnum.ORG_EMPLOYEES_VIEW)) this.checkForEmployee()
        this.#logger?.debug(value)
      })

    this.#store.userRolePermissions$
      .pipe(
        map((permissions: IRolePermission[]) =>
          permissions.filter((item) => item.enabled).map(({ permission }) => permission)
        ),
        tap((permissions) => this.#ngxPermissionsService.loadPermissions(permissions)),
        combineLatestWith(
          this.#translateService.onLangChange.pipe(startWith(null)),
          this.selectedOrganization$,
          this.#store.selectActiveScope(),
          this.#store.featureTenant$,
          this.#store.featureOrganizations$,
          this.#store.featureContextHydrated$
        ),
        takeUntilDestroyed(this.#destroyRef)
      )
      .subscribe(([, , org, scope]) => {
        this.organization = org
        this.applySidebarDefault(org, scope)
        this.menus.set(getFeatureMenus(scope.level, org, !this.#store.hasPermission(AIPermissionsEnum.XPERT_EDIT)))
        this.loadItems()
        void this.maybeOpenEntryOnboardingGuide()
        if (this.shouldTrackEntryOnboardingTargets()) {
          this.reloadEntryOnboardingSteps()
          this.advanceEntryOnboardingAfterScopeChange(scope.level)
          this.scheduleEntryOnboardingRefresh()
        } else {
          this.#entryOnboardingScopeLevel = scope.level
        }
      })
  }

  /*
   * This is app entry point after login
   */
  private async _createEntryPoint() {
    const id = this.#store.userId
    if (!id) return
    const cachedUser = this.#store.user
    const hasHydratedUser =
      !!cachedUser &&
      Array.isArray(cachedUser?.organizations) &&
      Array.isArray(cachedUser?.role?.rolePermissions) &&
      !!cachedUser?.tenant

    this.user = hasHydratedUser
      ? cachedUser
      : await this.#usersService.getMe([...CURRENT_USER_BOOTSTRAP_RELATIONS], CURRENT_USER_BOOTSTRAP_SELECT, {
          currentOrganizationId: this.#store.organizationId ?? this.#store.lastOrganizationId,
          limitOrganizations: true
        })

    //When a new user registers & logs in for the first time, he/she does not have tenantId.
    //In this case, we have to redirect the user to the onboarding page to create their first organization, tenant, role.
    if (!this.user.tenantId) {
      this.#router.navigate(['/onboarding/tenant'], {
        queryParams: { returnUrl: applicationSetupTarget(this.#router.url) }
      })
      return
    }

    this.#store.user = this.user

    const memberships = (this.user.organizations ?? []).filter(
      (membership) =>
        membership.isActive !== false && !!membership.organization?.id && membership.organization.isActive !== false
    )
    const organizations = memberships.map(({ organization }) => organization)
    const preferredOrganizationId = memberships.find((membership) => membership.isDefault)?.organizationId ?? null

    await this.#scopeService.initializeEntryScope(organizations, preferredOrganizationId)

    //tenant enabled/disabled features for relatives organizations
    const { tenant, role } = this.user
    const tenantFeatures = tenant?.featureOrganizations ?? []
    this.#store.featureTenant = tenantFeatures.filter((item) => !item.organizationId)
    this.#store.featureContextHydrated = Array.isArray(tenant?.featureOrganizations)
    this.#store.featureContextHydrationFailed = false
    if (this.#store.featureContextHydrated) {
      this.#store.featureContextHydrationLoading = false
    }

    //only enabled permissions assign to logged in user
    this.#store.userRolePermissions = role.rolePermissions.filter((permission) => permission.enabled)

    if (!this.#store.featureContextHydrated && !this.#store.featureContextHydrationLoading) {
      this.#store.featureContextHydrationLoading = true
      this.#store.featureContextHydrationFailed = false
      void this.hydrateCurrentUserContextInBackground(id)
    }
  }

  private async hydrateCurrentUserContextInBackground(userId: string) {
    try {
      await this.#currentUserHydrationService.getFeatureHydration()
    } catch (error) {
      this.#logger?.error(error)
      if (this.#store.userId !== userId) {
        return
      }
      this.#store.featureContextHydrationFailed = true
    } finally {
      this.#store.featureContextHydrationLoading = false
    }
  }

  private canCreateEntryOnboardingXpert() {
    return (
      this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT) &&
      this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT_BOSI) &&
      this.#store.hasPermission(AIPermissionsEnum.XPERT_EDIT)
    )
  }

  loadItems() {
    // ??
    this.menus.update((menus) => {
      return menus.map((item) => {
        this.refreshMenuItem(item)
        return item
      })
    })
  }

  refreshMenuItem(item: CloudMenuItem) {
    item.title = this.#translateService.instant('XP.MENU.' + item.data.translationKey, {
      Default: item.title || item.data.translationKey
    })
    if (item.data.permissionKeys || item.data.hide) {
      const anyPermission = item.data.permissionKeys
        ? item.data.permissionKeys.reduce((permission, key) => {
            return !!this.#rolesService.getRole(key) || this.#store.hasPermission(key) || permission
          }, false)
        : true

      item.hidden = !anyPermission || (item.data.hide && item.data.hide())

      if (anyPermission && item.data.organizationShortcut) {
        item.hidden = !this.organization
        if (!item.hidden) {
          item.link = item.data.urlPrefix + this.organization.id + item.data.urlPostfix
        }
      }
    }

    // enabled/disabled features from here
    if (Object.prototype.hasOwnProperty.call(item.data, 'featureKey') && item.hidden !== true) {
      if (this.#store.featureContextHydrated) {
        const { featureKey } = item.data
        const disabled = Array.isArray(featureKey)
          ? !featureKey.every((key) => this.#store.hasFeatureEnabled(key))
          : !this.#store.hasFeatureEnabled(featureKey)
        item.hidden = disabled || (item.data.hide && item.data.hide())
      }
    }

    if (item.children) {
      item.children.forEach((childItem) => {
        this.refreshMenuItem(childItem)
      })

      syncMenuParentStateFromChildren(item)
    }
  }

  checkForEmployee() {
    const { tenantId, id: userId } = this.#store.user
    this.#employeeService.getEmployeeByUserId(userId, [], { tenantId }).then(({ success }) => {
      this.isEmployee = success
    })
  }

  toggleSidebar() {
    this.onCollapsedChange(!this.renderedSidebarCollapsed())
  }

  onCollapsedChange(collapsed: boolean) {
    if (this.compactChat()) this.chatDrawerOpen.set(!collapsed)
    else this.sidebarCollapsed.set(collapsed)
  }

  private applySidebarDefault(organization: IOrganization | null | undefined, scope: ActiveScope) {
    if (this.#sidebarDefaultApplied) {
      return
    }

    if (scope.level === RequestScopeLevel.ORGANIZATION && organization?.id !== scope.organizationId) {
      return
    }

    this.#sidebarDefaultApplied = true
    this.sidebarCollapsed.set(
      scope.level !== RequestScopeLevel.ORGANIZATION || organization?.sidebarExpandedByDefault !== true
    )
  }

  startSidebarResize(event: PointerEvent) {
    if (event.button !== 0 || this.isMobile() || this.renderedSidebarCollapsed()) {
      return
    }

    const handle = event.currentTarget
    if (!(handle instanceof HTMLElement)) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    this.stopSidebarResize()

    const startX = event.clientX
    const startWidth = this.sidebarWidth()
    const abortController = new AbortController()
    this.#sidebarResizePointerId = event.pointerId
    this.#sidebarResizeHandle = handle
    this.#sidebarResizeAbortController = abortController
    this.sidebarResizing.set(true)
    document.body.classList.add('cursor-col-resize', 'select-none')
    handle.setPointerCapture(event.pointerId)

    document.addEventListener(
      'pointermove',
      (moveEvent) => {
        if (moveEvent.pointerId !== this.#sidebarResizePointerId) {
          return
        }

        this.sidebarWidth.set(this.clampSidebarWidth(startWidth + moveEvent.clientX - startX))
        moveEvent.preventDefault()
      },
      { signal: abortController.signal }
    )

    const finishResize = (endEvent: PointerEvent) => {
      if (endEvent.pointerId === this.#sidebarResizePointerId) {
        this.stopSidebarResize()
      }
    }
    document.addEventListener('pointerup', finishResize, { signal: abortController.signal })
    document.addEventListener('pointercancel', finishResize, { signal: abortController.signal })
    window.addEventListener('blur', () => this.stopSidebarResize(), {
      once: true,
      signal: abortController.signal
    })
  }

  onSidebarResizeLostPointerCapture() {
    if (this.#sidebarResizePointerId !== null) {
      this.stopSidebarResize()
    }
  }

  onSidebarResizeKeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 32 : 16
    const delta = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    if (!delta) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    this.sidebarWidth.update((width) => this.clampSidebarWidth(width + delta))
    this.persistSidebarWidth()
  }

  private stopSidebarResize() {
    const resizeHandle = this.#sidebarResizeHandle
    const resizePointerId = this.#sidebarResizePointerId

    this.#sidebarResizeAbortController?.abort()
    this.#sidebarResizeAbortController = null
    this.#sidebarResizeHandle = null
    this.#sidebarResizePointerId = null
    this.sidebarResizing.set(false)
    document.body.classList.remove('cursor-col-resize', 'select-none')

    if (resizeHandle && resizePointerId !== null && resizeHandle.hasPointerCapture(resizePointerId)) {
      resizeHandle.releasePointerCapture(resizePointerId)
    }

    if (resizePointerId !== null) {
      this.persistSidebarWidth()
    }
  }

  private clampSidebarWidth(width: number) {
    return Math.round(Math.max(this.sidebarMinWidth, Math.min(this.sidebarMaxWidth, width)))
  }

  private readSidebarWidth() {
    try {
      const storedWidth = Number(globalThis.localStorage?.getItem(FEATURE_SIDEBAR_WIDTH_STORAGE_KEY))
      return Number.isFinite(storedWidth) && storedWidth > 0
        ? Math.round(Math.max(FEATURE_SIDEBAR_MIN_WIDTH, Math.min(FEATURE_SIDEBAR_MAX_WIDTH, storedWidth)))
        : FEATURE_SIDEBAR_DEFAULT_WIDTH
    } catch {
      return FEATURE_SIDEBAR_DEFAULT_WIDTH
    }
  }

  private persistSidebarWidth() {
    try {
      globalThis.localStorage?.setItem(FEATURE_SIDEBAR_WIDTH_STORAGE_KEY, String(this.sidebarWidth()))
    } catch {
      // Local storage can be unavailable in restricted browser contexts.
    }
  }

  async onEntryOnboardingFinish() {
    if (this.entryOnboardingCreating()) return
    const scopeKey = this.entry.scopeKey()
    this.entryOnboardingCreating.set(true)
    this.entryOnboardingError.set('')
    try {
      await this.entry.saveMenu({
        status: 'completed',
        currentStep: this.entryOnboardingSteps()[this.entryOnboardingCurrent()]?.key ?? null,
        deferred: false
      })
      if (scopeKey !== this.entry.scopeKey()) return
      this.closeEntryOnboarding()
      await this.continueAfterMenuLearning()
    } catch (error) {
      if (scopeKey !== this.entry.scopeKey()) return
      this.entryOnboardingError.set(this.#translateService.instant('XP.EntryOnboarding.SaveFailed'))
      this.#logger.warn('Failed to complete menu learning', error)
    } finally {
      if (scopeKey === this.entry.scopeKey()) this.entryOnboardingCreating.set(false)
    }
  }

  private async continueAfterMenuLearning() {
    const target = new URLSearchParams(this.#router.url.split('?')[1]).get('onboardingReturn')
    const returnUrl = entryOnboardingReturnUrl(target ?? this.#router.url)
    const task = nextOrganizationEntryTask(this.entry.context(), this.canCreateEntryOnboardingXpert())
    if (task === 'applications' || task === 'bosi') {
      await this.#router.navigate(['/organization/setup'], { queryParams: { returnUrl } })
    } else if (target) await this.#router.navigateByUrl(returnUrl)
  }

  private closeEntryOnboarding() {
    this.cancelEntryOnboardingOpen()
    this.entryOnboardingSidebarExpanded.set(false)
    this.entryOnboardingOpen.set(false)
    this.entryOnboardingManuallyRequested.set(false)
    this.entryOnboardingCurrent.set(0)
  }

  async openEntryOnboardingGuide() {
    const scopeKey = this.entry.scopeKey()
    this.entryOnboardingScopeKey.set(scopeKey)
    this.entryOnboardingManuallyRequested.set(true)
    this.entryOnboardingCurrent.set(0)
    this.entryOnboardingError.set('')
    try {
      const context = await this.entry.refresh()
      if (scopeKey !== this.entry.scopeKey()) return
      if (!context?.enabled) {
        this.entryOnboardingManuallyRequested.set(false)
        return
      }
      await this.entry.defer('menu', false)
      if (scopeKey !== this.entry.scopeKey()) return
      if (this.#router.url.startsWith('/organization/setup') || this.platformSidebarHidden())
        await this.#router.navigate(['/chat'])
      if (scopeKey === this.entry.scopeKey()) this.scheduleEntryOnboardingOpen()
    } catch (error) {
      if (scopeKey !== this.entry.scopeKey()) return
      this.entryOnboardingManuallyRequested.set(false)
      this.#logger.warn('Failed to open menu learning', error)
    }
  }

  async resumeEntrySetup() {
    const context = this.entry.context()
    const bosiEnabled = this.canCreateEntryOnboardingXpert()
    const fromPlugins = isPluginManagementRoute(this.#router.url)
    try {
      if (!fromPlugins || !nextOrganizationEntryTask(context, bosiEnabled)) {
        const task = deferredOrganizationEntryTasks(context, bosiEnabled)[0]
        if (!task) return
        await this.entry.defer(task, false)
      }
      if (fromPlugins) {
        await this.#router.navigate(['/organization/setup'], {
          queryParams: { returnUrl: entryOnboardingReturnUrl(this.#router.url) }
        })
      } else await this.maybeOpenEntryOnboardingGuide()
    } catch (error) {
      this.entryOnboardingError.set(this.#translateService.instant('XP.EntryOnboarding.SaveFailed'))
      this.#logger.warn('Failed to resume entry setup', error)
    }
  }

  private maybeOpenEntryOnboardingGuide() {
    if (this.#entryCheck) return this.#entryCheck
    const key = this.entry.scopeKey()
    this.#entryCheck = this.checkEntryOnboarding().finally(() => {
      this.#entryCheck = null
      if (!this.#destroyRef.destroyed && key !== this.entry.scopeKey()) void this.maybeOpenEntryOnboardingGuide()
    })
    return this.#entryCheck
  }

  private entryGuidanceRouteActive() {
    return (
      !this.#destroyRef.destroyed &&
      !/^\/(?:auth|onboarding)(?:[/?#]|$)/.test(this.pendingRouteUrl() ?? this.#router.url)
    )
  }

  private async checkEntryOnboarding() {
    if (!this.#store.featureContextHydrated || !this.entryGuidanceRouteActive()) return
    const key = this.entry.scopeKey()
    if (key !== this.entryOnboardingScopeKey()) {
      this.closeEntryOnboarding()
      this.entryOnboardingCreating.set(false)
      this.entryOnboardingError.set('')
      this.entryOnboardingScopeKey.set(key)
      this.entryOnboardingSavedStepKey.set(null)
    }
    if (this.entryOnboardingManuallyRequested()) return
    this.#entryWaitingForDialog = isFeatureEntryOnboardingBlocked()
    if (this.#entryWaitingForDialog) return
    try {
      const context = await this.entry.refresh()
      if (!context || key !== this.entry.scopeKey() || !this.entryGuidanceRouteActive()) return
      if (isPluginManagementRoute(this.pendingRouteUrl() ?? this.#router.url)) {
        this.closeEntryOnboarding()
        return
      }
      if (this.#router.url.startsWith('/organization/setup') || applicationSetupTarget(this.#router.url)) return
      const task = nextOrganizationEntryTask(context, this.canCreateEntryOnboardingXpert())
      if (task === 'applications' || task === 'bosi') {
        this.closeEntryOnboarding()
        await this.#router.navigate(['/organization/setup'], {
          queryParams: { returnUrl: entryOnboardingReturnUrl(this.#router.url) }
        })
      } else if (task === 'menu' && !this.entryOnboardingOpen()) {
        this.#menuResumeStep = context.personal.menu.currentStep
        if (this.platformSidebarHidden())
          await this.#router.navigate(['/chat'], {
            queryParams: { onboardingReturn: entryOnboardingReturnUrl(this.#router.url) }
          })
        if (key !== this.entry.scopeKey()) return
        this.reloadEntryOnboardingSteps()
        const index = this.entryOnboardingSteps().findIndex((step) => step.key === context.personal.menu.currentStep)
        this.entryOnboardingCurrent.set(Math.max(0, index))
        this.scheduleEntryOnboardingOpen()
      }
    } catch (error) {
      this.#logger.warn('Failed to load organization entry progress', error)
    }
  }

  async onEntryOnboardingStepChange(index: number) {
    this.entryOnboardingCurrent.set(index)
    if (this.entryOnboardingError()) this.entryOnboardingSavedStepKey.set(null)
    await this.saveVisibleMenuProgress()
  }

  private async saveVisibleMenuProgress() {
    if (!this.entryOnboardingVisible()) return
    const context = this.entry.context(),
      step = this.entryOnboardingSteps()[this.entryOnboardingCurrent()]?.key
    if (!context || !step || context.personal.menu.status === 'completed') return
    const scopeKey = this.entry.scopeKey()
    const key = `${scopeKey}:${step}`
    if (this.entryOnboardingSavedStepKey() === key) return
    this.entryOnboardingSavedStepKey.set(key)
    try {
      await this.entry.saveMenu({ status: 'in_progress', currentStep: step, deferred: false })
      if (scopeKey === this.entry.scopeKey() && this.entryOnboardingSavedStepKey() === key)
        this.entryOnboardingError.set('')
    } catch (error) {
      if (scopeKey !== this.entry.scopeKey() || this.entryOnboardingSavedStepKey() !== key) return
      // Rendering the alert triggers our DOM observer. Only user navigation should retry this step.
      this.entryOnboardingError.set(this.#translateService.instant('XP.EntryOnboarding.SaveFailed'))
      this.#logger.warn('Failed to save menu learning progress', error)
    }
  }

  entryOnboardingRequiresOrganizationSwitch(current: number) {
    return (
      this.activeScope().level === RequestScopeLevel.TENANT &&
      isFeatureEntryOnboardingScopeStep(this.entryOnboardingSteps()[current])
    )
  }

  openEntryOnboardingScopeSwitcher() {
    globalThis.document?.querySelector<HTMLElement>('[data-onboarding-target="scope-switcher"]')?.click()
  }

  async onEntryOnboardingOpenChange(open: boolean) {
    const scopeKey = this.entry.scopeKey()
    this.entryOnboardingOpen.set(open)
    if (!open) {
      this.cancelEntryOnboardingOpen()
      this.entryOnboardingSavedStepKey.set(null)
      this.entryOnboardingSidebarExpanded.set(false)
      if (!this.entryOnboardingCreating()) {
        try {
          await this.entry.defer('menu')
          if (scopeKey !== this.entry.scopeKey()) return
          await this.continueAfterMenuLearning()
        } catch (error) {
          this.#logger.warn('Failed to defer menu learning', error)
        }
      }
      this.entryOnboardingManuallyRequested.set(false)
    }
  }

  private advanceEntryOnboardingAfterScopeChange(nextScopeLevel: RequestScopeLevel) {
    const previousScopeLevel = this.#entryOnboardingScopeLevel
    this.#entryOnboardingScopeLevel = nextScopeLevel

    const currentStep = this.entryOnboardingSteps()[this.entryOnboardingCurrent()]
    if (!shouldAdvanceFeatureEntryOnboardingAfterScopeChange(previousScopeLevel, nextScopeLevel, currentStep)) {
      return
    }

    this.entryOnboardingCurrent.set(Math.min(this.entryOnboardingCurrent() + 1, this.entryOnboardingSteps().length - 1))
  }

  private scheduleEntryOnboardingRefresh() {
    if (!this.shouldTrackEntryOnboardingTargets()) {
      return
    }

    if (this.#entryOnboardingRefreshHandle !== null) {
      return
    }

    this.#entryOnboardingRefreshHandle =
      globalThis.window?.setTimeout(() => {
        this.#entryOnboardingRefreshHandle = null
        this.refreshEntryOnboardingState()
      }, 0) ?? null

    if (this.#entryOnboardingRefreshHandle === null) {
      this.refreshEntryOnboardingState()
    }
  }

  private scheduleEntryOnboardingOpen() {
    this.cancelEntryOnboardingOpen()
    this.entryOnboardingSidebarExpanded.set(true)

    const open = () => {
      this.#entryOnboardingOpenHandle = null
      this.entryOnboardingOpen.set(true)
      this.reloadEntryOnboardingSteps()
      this.entryOnboardingSidebarExpanded.set(false)
      this.scheduleEntryOnboardingRefresh()
      void this.saveVisibleMenuProgress()
    }
    const delayMs = getFeatureEntryOnboardingOpenDelayMs(this.sidebarCollapsed())

    if (delayMs <= 0 || typeof globalThis.window === 'undefined') {
      open()
      return
    }

    this.#entryOnboardingOpenHandle = globalThis.window.setTimeout(open, delayMs)
  }

  private cancelEntryOnboardingOpen() {
    if (this.#entryOnboardingOpenHandle === null) {
      return
    }

    globalThis.window?.clearTimeout(this.#entryOnboardingOpenHandle)
    this.#entryOnboardingOpenHandle = null
  }

  private refreshEntryOnboardingState() {
    if (!this.shouldTrackEntryOnboardingTargets()) {
      return
    }

    const availableSteps = getAvailableFeatureEntryOnboardingSteps(this.entryOnboardingAllSteps())
    const blocked = isFeatureEntryOnboardingBlocked()

    if (!sameEntryOnboardingSteps(this.entryOnboardingSteps(), availableSteps)) {
      this.entryOnboardingSteps.set(availableSteps)
    }

    if (this.entryOnboardingBlocked() !== blocked) {
      this.entryOnboardingBlocked.set(blocked)
    }

    if (this.#menuResumeStep && availableSteps.length) {
      this.entryOnboardingCurrent.set(
        Math.max(
          0,
          availableSteps.findIndex((step) => step.key === this.#menuResumeStep)
        )
      )
      this.#menuResumeStep = null
    }

    if (this.entryOnboardingCurrent() >= availableSteps.length) {
      this.entryOnboardingCurrent.set(Math.max(availableSteps.length - 1, 0))
    }

    void this.saveVisibleMenuProgress()
  }

  private observeEntryOnboardingTargets() {
    if (typeof MutationObserver === 'undefined' || !globalThis.document?.body) {
      return
    }

    this.#entryOnboardingObserver = new MutationObserver(() => {
      this.scheduleEntryOnboardingRefresh()
      if (this.#entryWaitingForDialog && !isFeatureEntryOnboardingBlocked()) void this.maybeOpenEntryOnboardingGuide()
    })
    this.#entryOnboardingObserver.observe(globalThis.document.body, {
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'inert', 'aria-hidden', 'data-onboarding-target'],
      childList: true,
      subtree: true
    })

    this.#destroyRef.onDestroy(() => {
      this.#entryOnboardingObserver?.disconnect()
      this.#entryOnboardingObserver = null

      if (this.#entryOnboardingRefreshHandle !== null) {
        globalThis.window?.clearTimeout(this.#entryOnboardingRefreshHandle)
        this.#entryOnboardingRefreshHandle = null
      }
    })
  }

  private createEntryOnboardingSteps() {
    return createFeatureEntryOnboardingSteps((key) => this.#translateService.instant(key))
  }

  private reloadEntryOnboardingSteps() {
    this.entryOnboardingAllSteps.set(this.createEntryOnboardingSteps())
    this.refreshEntryOnboardingState()
  }

  private shouldTrackEntryOnboardingTargets() {
    return this.entryOnboardingOpen()
  }

  navigate(link: MenuCatalog) {
    switch (link) {
      case MenuCatalog.Settings:
        this.#router.navigate(['/settings'])
        break
    }
  }

  onBrandClick() {
    const activeComponent = this.mainOutlet()?.component as { newConversation?: () => void } | undefined
    if (this.#router.url.startsWith('/chat') && typeof activeComponent?.newConversation === 'function') {
      activeComponent.newConversation()
      return
    }

    this.#router.navigate(['/chat'])
  }

  // Shows and hides the loading spinner during RouterEvent changes
  navigationInterceptor(event: RouterEvent): void {
    if (event instanceof NavigationStart) {
      this.pendingRouteUrl.set(event.url)
      this.loading.set(true)
    }
    if (event instanceof NavigationEnd) {
      const url = event.urlAfterRedirects
      void this.maybeOpenEntryOnboardingGuide()
      this.activeRouteUrl.set(url)
      this.pendingRouteUrl.set(null)
      this.loading.set(false)
      if (
        this.#store.featureContextHydrationFailed &&
        !this.#store.featureContextHydrationLoading &&
        this.#store.userId
      ) {
        this.#store.featureContextHydrationLoading = true
        this.#store.featureContextHydrationFailed = false
        void this.hydrateCurrentUserContextInBackground(this.#store.userId)
      }
      if (url.match(/^\/settings(?:\/|$)/)) {
        this.#appService.setCatalog({
          catalog: MenuCatalog.Settings,
          id: !url.match(/^\/settings\/?$/)
        })
      } else {
        this.#appService.setCatalog({ catalog: null })
      }
    }

    // Set loading state to false in both of the below events to hide the spinner in case a request fails
    if (event instanceof NavigationCancel) {
      this.pendingRouteUrl.set(null)
      this.loading.set(false)
    }
    if (event instanceof NavigationError) {
      this.pendingRouteUrl.set(null)
      this.loading.set(false)
    }
  }

  toggleDark() {
    this.#appService.toggleDark()
  }

  toEnableCopilot() {
    this.#router.navigate(['settings', 'copilot'])
  }
}

function sameEntryOnboardingSteps(left: unknown[], right: unknown[]) {
  return left.length === right.length && left.every((step, index) => step === right[index])
}
