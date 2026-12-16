jest.mock('@cloud/app/@core/state', () => {
  const { signal } = jest.requireActual('@angular/core')

  return {
    CURRENT_USER_BOOTSTRAP_RELATIONS: [],
    CURRENT_USER_BOOTSTRAP_SELECT: {},
    CurrentUserHydrationService: class CurrentUserHydrationService {},
    UsersService: class UsersService {},
    injectUserPreferences: () => signal(null)
  }
})

jest.mock('../@core', () => ({
  AbilityActions: {
    Create: 'Create',
    Manage: 'Manage',
    Read: 'Read'
  },
  PermissionsEnum: { ORG_EMPLOYEES_VIEW: 'ORG_EMPLOYEES_VIEW' },
  AIPermissionsEnum: {
    XPERT_EDIT: 'XPERT_EDIT'
  },
  AiFeatureEnum: {
    FEATURE_XPERT: 'FEATURE_XPERT',
    FEATURE_XPERT_BOSI: 'FEATURE_XPERT_BOSI'
  },
  EmployeesService: class EmployeesService {},
  MenuCatalog: {
    Project: 1,
    Stories: 2,
    Models: 3,
    Settings: 4,
    IndicatorApp: 5
  },
  RequestScopeLevel: {
    TENANT: 'tenant',
    ORGANIZATION: 'organization'
  },
  ScopeService: class ScopeService {},
  Store: class Store {},
  UsersOrganizationsService: class UsersOrganizationsService {},
  XpertAPIService: class XpertAPIService {},
  XpertTypeEnum: {
    Agent: 'agent'
  },
  routeAnimations: []
}))

jest.mock('../app.service', () => ({
  AppService: class AppService {}
}))

import { WorkbenchPresentationService } from '../@core/services/workbench-presentation.service'
import { isWritableSignal, Renderer2, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { NavigationStart, Router } from '@angular/router'
import { CurrentUserHydrationService, UsersService } from '@cloud/app/@core/state'
import { TranslateService } from '@ngx-translate/core'
import { NGXLogger } from 'ngx-logger'
import { NgxPermissionsService, NgxRolesService } from 'ngx-permissions'
import { BehaviorSubject, of, Subject } from 'rxjs'
import {
  AIPermissionsEnum,
  AiFeatureEnum,
  EmployeesService,
  IUser,
  RequestScopeLevel,
  ScopeService,
  Store,
  UsersOrganizationsService,
  XpertAPIService,
  XpertTypeEnum
} from '../@core'
import { AppService } from '../app.service'
import { OrganizationEntryOnboardingService } from '../@core/services/organization-entry-onboarding.service'
import type { OrganizationOnboardingContext } from '@xpert-ai/contracts'
import { FEATURE_SIDEBAR_WIDTH_STORAGE_KEY, FeaturesComponent } from './features.component'

type FeatureTestOptions = {
  autoShownAt?: string | null
  hasBosiFeature?: boolean
  hasCreatePermission?: boolean
  hasXpertFeature?: boolean
  sidebarExpandedByDefault?: boolean
  xpertCount?: number
  canManageApplications?: boolean
  applicationStatus?: 'not_started' | 'in_progress' | 'completed'
  bosiState?: 'not_started' | 'completed'
  menuStatus?: 'not_started' | 'completed'
}

function mountEntryOnboardingTargets() {
  document.body.innerHTML = `
    <button data-onboarding-target="scope-switcher"></button>
    <button data-onboarding-target="plugins-marketplace"></button>
    <button data-onboarding-target="model-providers"></button>
    <button data-onboarding-target="workspace"></button>
  `
}

function createUser(autoShownAt?: string | null, sidebarExpandedByDefault?: boolean): IUser {
  return {
    id: 'user-1',
    tenantId: 'tenant-1',
    tenant: {
      id: 'tenant-1',
      featureOrganizations: []
    },
    role: {
      rolePermissions: [
        {
          permission: AIPermissionsEnum.XPERT_EDIT,
          enabled: true
        }
      ]
    },
    organizations: [
      {
        id: 'membership-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        userId: 'user-1',
        isDefault: true,
        isActive: true,
        organization: {
          id: 'org-1',
          isActive: true,
          name: 'Org 1',
          sidebarExpandedByDefault
        },
        preferences: autoShownAt
          ? {
              entryGuides: {
                bosi: {
                  autoShownAt
                }
              }
            }
          : {}
      }
    ]
  } as IUser
}

async function setup(options: FeatureTestOptions = {}) {
  const userSubject = new BehaviorSubject<IUser>(createUser(options.autoShownAt, options.sidebarExpandedByDefault))
  const routerEvents$ = new Subject()
  const selectedOrganizationSubject = new BehaviorSubject({
    id: 'org-1',
    sidebarExpandedByDefault: options.sidebarExpandedByDefault
  })
  const activeScope = signal({
    level: RequestScopeLevel.ORGANIZATION,
    organizationId: 'org-1'
  })
  const activeScopeSubject = new BehaviorSubject(activeScope())
  const store = {
    get user() {
      return userSubject.value
    },
    set user(user: IUser) {
      userSubject.next(user)
    },
    get featureContextHydrated() {
      return true
    },
    set featureContextHydrated(_hydrated: boolean) {},
    get featureContextHydrationLoading() {
      return false
    },
    set featureContextHydrationLoading(_loading: boolean) {},
    get featureContextHydrationFailed() {
      return false
    },
    set featureContextHydrationFailed(_failed: boolean) {},
    get featureTenant() {
      return []
    },
    set featureTenant(_features: unknown[]) {},
    user$: userSubject.asObservable(),
    userId: 'user-1',
    organizationId: 'org-1',
    lastOrganizationId: 'org-1',
    userRolePermissions$: of([
      {
        permission: AIPermissionsEnum.XPERT_EDIT,
        enabled: true
      }
    ]),
    selectedOrganization$: selectedOrganizationSubject.asObservable(),
    featureTenant$: of([]),
    featureOrganizations$: of([]),
    featureContextHydrated$: of(true),
    preferences: signal(null),
    updatePreferences: jest.fn(),
    selectActiveScope: jest.fn(() => activeScopeSubject.asObservable()),
    hasFeatureEnabled: jest.fn((feature: AiFeatureEnum) => {
      if (feature === AiFeatureEnum.FEATURE_XPERT) {
        return options.hasXpertFeature ?? true
      }

      if (feature === AiFeatureEnum.FEATURE_XPERT_BOSI) {
        return options.hasBosiFeature ?? true
      }

      return false
    }),
    hasPermission: jest.fn(() => options.hasCreatePermission ?? true)
  }
  const xpertService = {
    getMyAll: jest.fn(() =>
      of({
        items: [],
        total: options.xpertCount ?? 0
      })
    )
  }
  const updatedMembership = {
    ...userSubject.value.organizations[0],
    preferences: {
      entryGuides: {
        bosi: {
          autoShownAt: '2026-07-02T00:00:00.000Z'
        }
      }
    }
  }
  const usersOrganizationsService = {
    markEntryGuideAutoShown: jest.fn(() => Promise.resolve(updatedMembership))
  }
  const router = {
    events: routerEvents$.asObservable(),
    navigate: jest.fn(),
    navigateByUrl: jest.fn(),
    url: '/chat'
  }

  const context = signal<OrganizationOnboardingContext>({
    organization: userSubject.value.organizations[0].organization,
    enabled: true,
    canManageApplications: options.canManageApplications ?? false,
    canCreateBosi: options.hasCreatePermission ?? true,
    applications: options.canManageApplications
      ? {
          status: options.applicationStatus ?? 'completed',
          revision: 0,
          selectedApplications: [],
          currentApplication: null
        }
      : null,
    bosiState: options.bosiState ?? 'completed',
    personal: {
      revision: 0,
      applicationsDeferred: false,
      bosi: { step: 'intro', capabilities: [], modelId: null, deferred: false },
      menu: { status: options.menuStatus ?? 'not_started', currentStep: null, deferred: false }
    }
  })
  const entry = {
    context,
    scopeKey: () => 'tenant-1:org-1:user-1',
    refresh: jest.fn(async () => context()),
    saveMenu: jest.fn(async (menu) => context.update((value) => ({ ...value, personal: { ...value.personal, menu } }))),
    defer: jest.fn(async (task: 'applications' | 'bosi' | 'menu', deferred = true) =>
      context.update((value) => ({
        ...value,
        personal: {
          ...value.personal,
          ...(task === 'applications'
            ? { applicationsDeferred: deferred }
            : { [task]: { ...value.personal[task], deferred } })
        }
      }))
    )
  }
  await TestBed.configureTestingModule({
    providers: [
      { provide: OrganizationEntryOnboardingService, useValue: entry },
      {
        provide: AppService,
        useValue: {
          fullscreenIndex$: of(null),
          isMobile: signal(false),
          title: signal('')
        }
      },
      {
        provide: CurrentUserHydrationService,
        useValue: {
          getFeatureHydration: jest.fn(() => Promise.resolve())
        }
      },
      {
        provide: EmployeesService,
        useValue: {
          getEmployeeByUserId: jest.fn(() => Promise.resolve({ success: false }))
        }
      },
      {
        provide: NGXLogger,
        useValue: {
          debug: jest.fn(),
          error: jest.fn(),
          warn: jest.fn()
        }
      },
      {
        provide: NgxPermissionsService,
        useValue: {
          loadPermissions: jest.fn()
        }
      },
      {
        provide: NgxRolesService,
        useValue: {
          getRole: jest.fn(() => null)
        }
      },
      {
        provide: Renderer2,
        useValue: {}
      },
      {
        provide: Router,
        useValue: router
      },
      {
        provide: ScopeService,
        useValue: {
          activeScope,
          initializeEntryScope: jest.fn(),
          scopeLevel: signal(RequestScopeLevel.ORGANIZATION)
        }
      },
      {
        provide: Store,
        useValue: store
      },
      {
        provide: TranslateService,
        useValue: {
          instant: jest.fn((key: string) => key),
          onLangChange: of(null),
          stream: jest.fn(() => of({}))
        }
      },
      {
        provide: UsersOrganizationsService,
        useValue: usersOrganizationsService
      },
      {
        provide: UsersService,
        useValue: {
          getMe: jest.fn(() => Promise.resolve(userSubject.value))
        }
      },
      {
        provide: XpertAPIService,
        useValue: xpertService
      }
    ]
  })

  const component = TestBed.runInInjectionContext(() => new FeaturesComponent())
  component.user = userSubject.value
  component.sidebarCollapsed.set(false)

  return {
    component,
    entry,
    activeScopeSubject,
    store,
    router,
    selectedOrganizationSubject,
    usersOrganizationsService,
    xpertService
  }
}

describe('FeaturesComponent sidebar organization default', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    TestBed.resetTestingModule()
  })

  it('keeps narrow chat navigation separate from the expanded desktop layout', async () => {
    const { component } = await setup({ sidebarExpandedByDefault: true })
    const mobile = TestBed.inject(AppService).isMobile
    if (!isWritableSignal(mobile)) throw Error('Expected a controllable viewport')
    component.activeRouteUrl.set('/chat/x/assistant/c')
    mobile.set(true)
    expect(component.renderedSidebarCollapsed()).toBe(true)
    component.toggleSidebar()
    expect(component.chatDrawerVisible()).toBe(true)
    component.onCollapsedChange(true)
    expect(component.chatDrawerVisible()).toBe(false)
    component.onCollapsedChange(false)
    component.activeRouteUrl.set('/chat/x/another/c')
    expect(component.renderedSidebarCollapsed()).toBe(true)
    mobile.set(false)
    expect(component.renderedSidebarCollapsed()).toBe(false)
    expect(component.sidebarCollapsed()).toBe(false)
  })

  it('restores the saved sidebar width and collapse choice after an immersive workbench leaves', async () => {
    const { component } = await setup()
    component.sidebarWidth.set(320)
    component.sidebarCollapsed.set(false)
    const leave = TestBed.inject(WorkbenchPresentationService).enter()
    expect(component.workbenchImmersive()).toBe(true)
    expect(component.sidebarWidth()).toBe(320)
    expect(component.sidebarCollapsed()).toBe(false)
    leave()
    expect(component.workbenchImmersive()).toBe(false)
    expect(component.sidebarWidth()).toBe(320)
    expect(component.sidebarCollapsed()).toBe(false)
  })

  it('shows the sidebar when a framed link is opened in a normal tab', async () => {
    const { component } = await setup()
    component.activeRouteUrl.set('/project/example?embed=1')
    expect(component.platformSidebarHidden()).toBe(false)
    expect(component.projectListLink()).toBe('/project')
  })

  it('leaves project navigation to the host only when the frame supplies a directory', async () => {
    const frame = document.createElement('iframe')
    document.body.appendChild(frame)
    const parent = jest.spyOn(window, 'parent', 'get').mockReturnValue(frame.contentWindow!)
    try {
      const { component } = await setup()
      component.activeRouteUrl.set('/project/example')
      expect(component.platformSidebarHidden()).toBe(false)
      expect(component.projectListLink()).toBe('/project')
      component.activeRouteUrl.set('/project/example?embed=1')
      expect(component.projectListLink()).toBeNull()
      component.activeRouteUrl.set('/project/example/timeline?embed=1')
      expect(component.platformSidebarHidden()).toBe(true)
      expect(component.projectListLink()).toBeNull()
      expect(component.workbenchImmersive()).toBe(false)
      component.activeRouteUrl.set('/project/example?embed=0')
      expect(component.platformSidebarHidden()).toBe(false)
      expect(component.projectListLink()).toBe('/project')
      component.activeRouteUrl.set('/chat?embed=1')
      expect(component.platformSidebarHidden()).toBe(false)
      expect(component.projectListLink()).toBe('/project')
    } finally {
      parent.mockRestore()
      frame.remove()
    }
  })

  it('hides the platform sidebar only inside settings without changing its saved layout', async () => {
    const { component } = await setup()
    component.sidebarWidth.set(320)
    component.sidebarCollapsed.set(false)
    component.activeRouteUrl.set('/settings/account/profile?tab=details')
    expect(component.platformSidebarHidden()).toBe(true)
    expect(component.sidebarWidth()).toBe(320)
    expect(component.sidebarCollapsed()).toBe(false)
    component.activeRouteUrl.set('/chat')
    expect(component.platformSidebarHidden()).toBe(false)
    expect(component.sidebarWidth()).toBe(320)
    expect(component.sidebarCollapsed()).toBe(false)
    component.activeRouteUrl.set('/settings-other')
    expect(component.platformSidebarHidden()).toBe(false)
  })

  it('expands the sidebar when the active organization enables the default', async () => {
    const { component } = await setup({ sidebarExpandedByDefault: true })
    component.sidebarCollapsed.set(true)

    await component.ngOnInit()

    expect(component.sidebarCollapsed()).toBe(false)
  })

  it('does not overwrite a manual choice when the organization changes', async () => {
    const { activeScopeSubject, component, selectedOrganizationSubject } = await setup({
      sidebarExpandedByDefault: true
    })
    component.sidebarCollapsed.set(true)
    await component.ngOnInit()

    component.sidebarCollapsed.set(true)
    selectedOrganizationSubject.next({ id: 'org-1', sidebarExpandedByDefault: true })

    expect(component.sidebarCollapsed()).toBe(true)

    activeScopeSubject.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-2' })
    selectedOrganizationSubject.next({ id: 'org-2', sidebarExpandedByDefault: true })

    expect(component.sidebarCollapsed()).toBe(true)
  })
})

describe('FeaturesComponent sidebar width', () => {
  afterEach(() => {
    localStorage.removeItem(FEATURE_SIDEBAR_WIDTH_STORAGE_KEY)
    document.body.innerHTML = ''
    TestBed.resetTestingModule()
  })

  it('restores the expanded sidebar width and persists keyboard resizing', async () => {
    localStorage.setItem(FEATURE_SIDEBAR_WIDTH_STORAGE_KEY, '360')
    const { component } = await setup()

    expect(component.sidebarWidth()).toBe(360)

    component.onSidebarResizeKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))

    expect(component.sidebarWidth()).toBe(376)
    expect(localStorage.getItem(FEATURE_SIDEBAR_WIDTH_STORAGE_KEY)).toBe('376')
  })

  it('clamps a restored width to the supported range', async () => {
    localStorage.setItem(FEATURE_SIDEBAR_WIDTH_STORAGE_KEY, '999')
    const { component } = await setup()

    expect(component.sidebarWidth()).toBe(component.sidebarMaxWidth)
  })

  it('resizes and persists the sidebar through pointer events', async () => {
    const { component } = await setup()
    const handle = document.createElement('button')
    Object.defineProperties(handle, {
      setPointerCapture: { value: jest.fn() },
      hasPointerCapture: { value: jest.fn(() => false) },
      releasePointerCapture: { value: jest.fn() }
    })
    document.body.appendChild(handle)
    handle.addEventListener('pointerdown', (event) => component.startSidebarResize(event))

    const pointerDown = new Event('pointerdown', { bubbles: true, cancelable: true })
    Object.defineProperties(pointerDown, {
      button: { value: 0 },
      clientX: { value: 256 },
      pointerId: { value: 7 }
    })
    handle.dispatchEvent(pointerDown)

    const pointerMove = new Event('pointermove', { bubbles: true, cancelable: true })
    Object.defineProperties(pointerMove, {
      clientX: { value: 336 },
      pointerId: { value: 7 }
    })
    document.dispatchEvent(pointerMove)

    const pointerUp = new Event('pointerup', { bubbles: true, cancelable: true })
    Object.defineProperty(pointerUp, 'pointerId', { value: 7 })
    document.dispatchEvent(pointerUp)

    expect(component.sidebarWidth()).toBe(336)
    expect(component.sidebarResizing()).toBe(false)
    expect(localStorage.getItem(FEATURE_SIDEBAR_WIDTH_STORAGE_KEY)).toBe('336')
  })
})

describe('FeaturesComponent entry onboarding', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    TestBed.resetTestingModule()
  })

  it('shows menu learning first and continues to organization setup for managers', async () => {
    mountEntryOnboardingTargets()
    const { component, entry, router } = await setup({
      canManageApplications: true,
      applicationStatus: 'not_started',
      bosiState: 'not_started'
    })
    await component['maybeOpenEntryOnboardingGuide']()
    expect(component.entryOnboardingVisible()).toBe(true)
    expect(router.navigate).not.toHaveBeenCalled()
    await component.onEntryOnboardingFinish()
    expect(router.navigate).toHaveBeenCalledWith(['/organization/setup'], { queryParams: { returnUrl: '/chat' } })
    expect(component.entryOnboardingOpen()).toBe(false)
    expect(entry.context().applications.status).toBe('not_started')
    expect(entry.context().bosiState).toBe('not_started')
    expect(entry.context().personal.menu.status).toBe('completed')
  })

  it('continues to personal setup after menu learning for members and retains the original destination', async () => {
    mountEntryOnboardingTargets()
    const { component, entry, router } = await setup({ bosiState: 'not_started' })
    router.url = '/chat?onboardingReturn=%2Fsettings%2Fgeneral'
    await component['maybeOpenEntryOnboardingGuide']()
    expect(component.entryOnboardingVisible()).toBe(true)
    expect(router.navigate).not.toHaveBeenCalled()
    await component.onEntryOnboardingFinish()
    expect(router.navigate).toHaveBeenCalledWith(['/organization/setup'], {
      queryParams: { returnUrl: '/settings/general' }
    })
    expect(router.navigateByUrl).not.toHaveBeenCalled()
    expect(entry.context().canManageApplications).toBe(false)
    expect(entry.context().applications).toBeNull()
    expect(entry.context().bosiState).toBe('not_started')
  })

  it('clears the previous save error after successfully saving a menu step', async () => {
    mountEntryOnboardingTargets()
    const { component, entry } = await setup()
    await component['maybeOpenEntryOnboardingGuide']()
    entry.saveMenu.mockRejectedValueOnce(new Error('Save failed'))
    await component.onEntryOnboardingStepChange(1)
    expect(component.entryOnboardingError()).toBe('XP.EntryOnboarding.SaveFailed')
    const attempts = entry.saveMenu.mock.calls.length
    await component['saveVisibleMenuProgress']()
    expect(entry.saveMenu).toHaveBeenCalledTimes(attempts)
    await component.onEntryOnboardingStepChange(1)
    expect(component.entryOnboardingError()).toBe('')
  })

  it('keeps menu learning open when saving completion fails', async () => {
    const { component, entry, router } = await setup({ bosiState: 'not_started' })
    component.entryOnboardingOpen.set(true)
    entry.saveMenu.mockRejectedValueOnce(new Error('Save failed'))
    await component.onEntryOnboardingFinish()
    expect(component.entryOnboardingOpen()).toBe(true)
    expect(entry.context().personal.menu.status).toBe('not_started')
    expect(component.entryOnboardingError()).toBe('XP.EntryOnboarding.SaveFailed')
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('continues after deferring menu learning without marking it complete', async () => {
    const { component, entry, router } = await setup({
      canManageApplications: true,
      applicationStatus: 'not_started',
      bosiState: 'not_started'
    })
    await component.onEntryOnboardingOpenChange(false)
    expect(router.navigate).toHaveBeenCalledWith(['/organization/setup'], { queryParams: { returnUrl: '/chat' } })
    expect(entry.context().personal.menu).toEqual({ status: 'not_started', currentStep: null, deferred: true })
    expect(entry.context().applications.status).toBe('not_started')
    expect(entry.context().bosiState).toBe('not_started')
  })

  it.each(['/plugins', '/plugins?category=plugins&search=app', '/plugins/marketplace/@example/app#readme'])(
    'keeps %s accessible and lets the user explicitly resume unfinished setup',
    async (url) => {
      const { component, entry, router } = await setup({
        menuStatus: 'completed',
        canManageApplications: true,
        applicationStatus: 'in_progress',
        bosiState: 'not_started'
      })
      router.url = url
      component.activeRouteUrl.set(url)
      await component['maybeOpenEntryOnboardingGuide']()
      expect(router.navigate).not.toHaveBeenCalled()
      expect(component.entrySetupPending()).toBe(true)
      await component.resumeEntrySetup()
      expect(router.navigate).toHaveBeenCalledWith(['/organization/setup'], { queryParams: { returnUrl: url } })
      expect(entry.defer).not.toHaveBeenCalled()
      expect(entry.context().applications.status).toBe('in_progress')
    }
  )

  it('does not redirect a pending plugin navigation and resumes normal guidance elsewhere', async () => {
    const { component, router } = await setup({
      menuStatus: 'completed',
      canManageApplications: true,
      applicationStatus: 'not_started'
    })
    const check = component['maybeOpenEntryOnboardingGuide']()
    component.navigationInterceptor(new NavigationStart(1, '/plugins?category=marketplace'))
    await check
    expect(router.navigate).not.toHaveBeenCalled()
    component.pendingRouteUrl.set(null)
    router.url = '/plugins-other'
    await component['maybeOpenEntryOnboardingGuide']()
    expect(router.navigate).toHaveBeenCalledWith(['/organization/setup'], {
      queryParams: { returnUrl: '/plugins-other' }
    })
  })

  it('allows plugin recovery even before menu learning and does not save a deferral', async () => {
    mountEntryOnboardingTargets()
    const { component, entry, router } = await setup()
    router.url = '/plugins'
    await component['maybeOpenEntryOnboardingGuide']()
    expect(component.entryOnboardingOpen()).toBe(false)
    expect(entry.saveMenu).not.toHaveBeenCalled()
    expect(entry.defer).not.toHaveBeenCalled()
  })

  it('can resume previously deferred setup from the plugin page', async () => {
    const { component, entry, router } = await setup({
      menuStatus: 'completed',
      canManageApplications: true,
      applicationStatus: 'in_progress'
    })
    await entry.defer('applications')
    router.url = '/plugins'
    component.activeRouteUrl.set(router.url)
    await component['maybeOpenEntryOnboardingGuide']()
    expect(router.navigate).not.toHaveBeenCalled()
    await component.resumeEntrySetup()
    expect(entry.defer).toHaveBeenLastCalledWith('applications', false)
    expect(router.navigate).toHaveBeenCalledWith(['/organization/setup'], { queryParams: { returnUrl: '/plugins' } })
  })

  it('does not interrupt logout with an unfinished organization or personal task', async () => {
    const { component, entry, router } = await setup({
      canManageApplications: true,
      applicationStatus: 'not_started',
      bosiState: 'not_started'
    })
    component.navigationInterceptor(new NavigationStart(1, '/auth/logout'))
    await component['maybeOpenEntryOnboardingGuide']()
    expect(entry.refresh).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('ignores a pending entry check after navigation leaves the workspace', async () => {
    const { component, entry, router } = await setup({
      canManageApplications: true,
      applicationStatus: 'not_started',
      bosiState: 'not_started'
    })
    let resolve: (value: OrganizationOnboardingContext) => void
    const pending = new Promise<OrganizationOnboardingContext>((done) => {
      resolve = done
    })
    entry.refresh.mockImplementationOnce(() => pending)
    const check = component['maybeOpenEntryOnboardingGuide']()
    component.navigationInterceptor(new NavigationStart(2, '/auth/logout'))
    router.url = '/auth/logout'
    resolve(entry.context())
    await check
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('routes personal setup through the same entry after organization setup is complete', async () => {
    const { component, router } = await setup({
      canManageApplications: true,
      bosiState: 'not_started',
      menuStatus: 'completed'
    })
    await component['maybeOpenEntryOnboardingGuide']()
    expect(router.navigate).toHaveBeenCalledWith(['/organization/setup'], { queryParams: { returnUrl: '/chat' } })
  })

  it('offers unfinished menu learning even with an existing Bosi without completing it on display', async () => {
    mountEntryOnboardingTargets()
    const { component, entry, usersOrganizationsService, xpertService } = await setup({
      xpertCount: 5,
      autoShownAt: '2026-07-01T00:00:00Z'
    })
    await component['maybeOpenEntryOnboardingGuide']()
    expect(component.entryOnboardingVisible()).toBe(true)
    expect(entry.saveMenu).toHaveBeenCalledWith({
      status: 'in_progress',
      currentStep: 'scope-switcher',
      deferred: false
    })
    expect(xpertService.getMyAll).not.toHaveBeenCalled()
    expect(usersOrganizationsService.markEntryGuideAutoShown).not.toHaveBeenCalled()
  })

  it('offers menu learning to members without management or Assistant creation permissions', async () => {
    mountEntryOnboardingTargets()
    const { component, router } = await setup({ hasCreatePermission: false, bosiState: 'not_started' })
    await component['maybeOpenEntryOnboardingGuide']()
    expect(component.entryOnboardingVisible()).toBe(true)
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('does not repeat completed menu learning', async () => {
    mountEntryOnboardingTargets()
    const { component, entry } = await setup({ menuStatus: 'completed' })
    await component['maybeOpenEntryOnboardingGuide']()
    expect(component.entryOnboardingOpen()).toBe(false)
    expect(entry.saveMenu).not.toHaveBeenCalled()
  })

  it('closes a manually opened guide when the account or organization changes', async () => {
    mountEntryOnboardingTargets()
    const { component, entry } = await setup({ menuStatus: 'completed' })
    await component.openEntryOnboardingGuide()
    expect(component.entryOnboardingOpen()).toBe(true)
    jest.spyOn(entry, 'scopeKey').mockReturnValue('tenant-1:org-2:user-1')
    await component['maybeOpenEntryOnboardingGuide']()
    expect(component.entryOnboardingOpen()).toBe(false)
    expect(component.entryOnboardingManuallyRequested()).toBe(false)
  })

  it('finishes only menu progress and restores the original internal destination', async () => {
    const { component, entry, router } = await setup()
    router.url = '/chat?onboardingReturn=%2Fsettings%2Fgeneral'
    component.entryOnboardingOpen.set(true)
    await component.onEntryOnboardingFinish()
    expect(entry.saveMenu).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
    expect(entry.defer).not.toHaveBeenCalled()
    expect(router.navigateByUrl).toHaveBeenCalledWith('/settings/general')
    expect(component.entryOnboardingOpen()).toBe(false)
  })

  it('defers only menu learning when dismissed', async () => {
    const { component, entry } = await setup()
    await component.onEntryOnboardingOpenChange(false)
    expect(entry.defer).toHaveBeenCalledWith('menu')
    expect(entry.saveMenu).not.toHaveBeenCalled()
  })

  it('does not interrupt another dialog with automatic setup', async () => {
    document.body.innerHTML = '<div class="cdk-dialog-container"></div>'
    const { component, router } = await setup({ canManageApplications: true, applicationStatus: 'not_started' })
    await component['maybeOpenEntryOnboardingGuide']()
    expect(router.navigate).not.toHaveBeenCalled()
    expect(component.entryOnboardingOpen()).toBe(false)
  })

  it('moves menu learning off layouts whose sidebar is hidden', async () => {
    const { component, router } = await setup()
    router.url = '/settings/general'
    component.activeRouteUrl.set(router.url)
    await component['maybeOpenEntryOnboardingGuide']()
    expect(router.navigate).toHaveBeenCalledWith(['/chat'], { queryParams: { onboardingReturn: '/settings/general' } })
  })
})
