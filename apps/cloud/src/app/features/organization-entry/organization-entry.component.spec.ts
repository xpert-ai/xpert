import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, NavigationEnd, Router, convertToParamMap } from '@angular/router'
import { BehaviorSubject, Subject } from 'rxjs'
import { IOrganization, OrganizationOnboardingContext, RequestScopeLevel } from '@xpert-ai/contracts'
import { Store } from '@cloud/app/@core'
import { OrganizationEntryOnboardingService } from '@cloud/app/@core/services/organization-entry-onboarding.service'
import { OrganizationEntryComponent } from './organization-entry.component'

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

describe('organization entry page coordination', () => {
  const context = signal<OrganizationOnboardingContext | null>(null)
  const entry = {
    context,
    refresh: jest.fn(async () => context()),
    saveApplications: jest.fn(),
    completeApplications: jest.fn(async () =>
      context.update((value) => ({ ...value, applications: { ...value.applications, status: 'completed' } }))
    ),
    saveBosi: jest.fn(),
    defer: jest.fn(async (task: 'applications' | 'bosi' | 'menu') =>
      context.update((value) => ({
        ...value,
        personal: {
          ...value.personal,
          ...(task === 'applications'
            ? { applicationsDeferred: true }
            : { [task]: { ...value.personal[task], deferred: true } })
        }
      }))
    )
  }
  const route = {
    snapshot: {
      queryParamMap: convertToParamMap({ returnUrl: '/settings/general' }),
      firstChild: null as { routeConfig: { path: string } } | null
    }
  }
  const users = new BehaviorSubject({ id: 'user', tenantId: 'tenant', name: 'Initial' })
  const scopes = new BehaviorSubject({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org' })
  const events = new Subject<NavigationEnd>()
  const router = {
    events,
    navigate: jest.fn(async (commands: string[], options?: { queryParams?: Record<string, string> }) => {
      if (commands[0] === 'applications' || commands[0] === 'bosi') {
        route.snapshot.firstChild = { routeConfig: { path: commands[0] } }
        route.snapshot.queryParamMap = convertToParamMap(options?.queryParams ?? {})
      }
      return true
    }),
    navigateByUrl: jest.fn()
  }
  beforeEach(() => {
    jest.clearAllMocks()
    users.next({ id: 'user', tenantId: 'tenant', name: 'Initial' })
    scopes.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org' })
    context.set({
      organization: { id: 'org', name: 'Org' } as IOrganization,
      enabled: true,
      canManageApplications: true,
      canCreateBosi: true,
      applications: { status: 'not_started', revision: 0, selectedApplications: [], currentApplication: null },
      bosiState: 'not_started',
      personal: {
        revision: 0,
        applicationsDeferred: false,
        bosi: { step: 'intro', capabilities: [], modelId: null, deferred: false },
        menu: { status: 'completed', currentStep: 'account', deferred: false }
      }
    })
    route.snapshot.firstChild = null
    route.snapshot.queryParamMap = convertToParamMap({ returnUrl: '/settings/general' })
    TestBed.configureTestingModule({
      imports: [OrganizationEntryComponent],
      providers: [
        { provide: OrganizationEntryOnboardingService, useValue: entry },
        {
          provide: Store,
          useValue: {
            user$: users,
            selectActiveScope: () => scopes,
            hasFeatureEnabled: () => true
          }
        },
        { provide: ActivatedRoute, useValue: route },
        { provide: Router, useValue: router }
      ]
    }).overrideComponent(OrganizationEntryComponent, { set: { template: '', imports: [], providers: [] } })
  })
  afterEach(() => TestBed.resetTestingModule())
  async function create() {
    const fixture = TestBed.createComponent(OrganizationEntryComponent)
    fixture.detectChanges()
    await flush()
    return fixture.componentInstance
  }
  it.each([true, false])(
    'starts menu learning before setup for management permission %s',
    async (canManageApplications) => {
      context.update((value) => ({
        ...value,
        canManageApplications,
        applications: canManageApplications ? value.applications : null,
        personal: { ...value.personal, menu: { status: 'not_started', currentStep: null, deferred: false } }
      }))
      const component = await create()
      expect(component.task()).toBeNull()
      expect(router.navigate).toHaveBeenLastCalledWith(['/chat'], {
        queryParams: { onboardingReturn: '/settings/general' }
      })
      expect(entry.saveApplications).not.toHaveBeenCalled()
      expect(entry.saveBosi).not.toHaveBeenCalled()
    }
  )
  it('keeps the active page mounted when account metadata or the same scope refreshes', async () => {
    const fixture = TestBed.createComponent(OrganizationEntryComponent)
    fixture.detectChanges()
    await flush()
    const component = fixture.componentInstance
    const setTask = jest.spyOn(component.task, 'set')
    entry.refresh.mockClear()
    users.next({ id: 'user', tenantId: 'tenant', name: 'Updated profile' })
    scopes.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org' })
    fixture.detectChanges()
    await flush()
    expect(entry.refresh).toHaveBeenCalledTimes(1)
    expect(setTask).not.toHaveBeenCalledWith(null)
    expect(component.task()).toBe('applications')
  })
  it('rechecks the guide when the authenticated user or organization changes', async () => {
    const fixture = TestBed.createComponent(OrganizationEntryComponent)
    fixture.detectChanges()
    await flush()
    entry.refresh.mockClear()
    users.next({ id: 'other', tenantId: 'tenant', name: 'Other user' })
    fixture.detectChanges()
    await flush()
    expect(entry.refresh).toHaveBeenCalledTimes(1)
    scopes.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'other-org' })
    fixture.detectChanges()
    await flush()
    expect(entry.refresh).toHaveBeenCalledTimes(2)
  })
  it('finishes the shared organization task before advancing to personal Bosi', async () => {
    const component = await create()
    expect(component.task()).toBe('applications')
    const ready = [{ pluginName: 'fixture', appName: 'ready' }]
    await component.applicationNavigation.finish(ready)
    expect(entry.saveApplications).toHaveBeenCalledWith(ready, null)
    expect(entry.saveApplications.mock.invocationCallOrder[0]).toBeLessThan(
      entry.completeApplications.mock.invocationCallOrder[0]
    )
    expect(entry.completeApplications).toHaveBeenCalledTimes(1)
    expect(component.task()).toBe('bosi')
    expect(context().personal.menu.status).toBe('completed')
    expect(router.navigate).toHaveBeenNthCalledWith(1, ['applications'], {
      relativeTo: route,
      queryParams: { returnUrl: '/settings/general' },
      replaceUrl: true
    })
    expect(router.navigate).toHaveBeenLastCalledWith(['bosi'], {
      relativeTo: route,
      queryParams: { returnUrl: '/settings/general' },
      replaceUrl: true
    })
  })
  it('persists the browsed app without changing existing saved application choices', async () => {
    const saved = [{ pluginName: 'fixture', appName: 'existing' }]
    context.update((value) => ({ ...value, applications: { ...value.applications, selectedApplications: saved } }))
    const component = await create()
    const browsed = { pluginName: 'fixture', appName: 'browsed' }
    let release: () => void
    entry.saveApplications.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)))
    const saving = component.applicationNavigation.select(browsed)
    expect(component.applicationNavigation.busy()).toBe(false)
    release()
    await saving
    expect(entry.saveApplications).toHaveBeenCalledWith(saved, browsed)
    expect(entry.completeApplications).not.toHaveBeenCalled()
  })
  it('keeps the organization step open when saving completed applications fails', async () => {
    const component = await create()
    entry.saveApplications.mockRejectedValueOnce(new Error('Progress conflict'))
    await expect(component.applicationNavigation.finish([])).rejects.toThrow('Progress conflict')
    expect(component.error()).toBe('')
    expect(entry.completeApplications).not.toHaveBeenCalled()
    expect(component.task()).toBe('applications')
  })
  it('defers organization setup for the actor and continues without marking the organization complete', async () => {
    const component = await create()
    await component.applicationNavigation.defer()
    expect(context().applications.status).toBe('not_started')
    expect(component.task()).toBe('bosi')
    await component.deferBosi()
    expect(context().bosiState).toBe('not_started')
    expect(router.navigateByUrl).toHaveBeenCalledWith('/settings/general')
  })
  it('does not offer organization steps to members and does not recreate a ready Bosi', async () => {
    context.update((value) => ({ ...value, canManageApplications: false, applications: null, bosiState: 'completed' }))
    const component = await create()
    expect(component.task()).toBeNull()
    expect(router.navigateByUrl).toHaveBeenCalledWith('/settings/general')
    expect(entry.completeApplications).not.toHaveBeenCalled()
    expect(entry.saveBosi).not.toHaveBeenCalled()
  })
  it('allows managers to revisit completed organization setup explicitly', async () => {
    route.snapshot.queryParamMap = convertToParamMap({ task: 'applications' })
    context.update((value) => ({
      ...value,
      bosiState: 'completed',
      applications: { ...value.applications, status: 'completed' },
      personal: { ...value.personal, menu: { ...value.personal.menu, status: 'completed' } }
    }))
    const component = await create()
    expect(component.task()).toBe('applications')
    expect(component.applicationNavigation.completed()).toBe(true)
    expect(route.snapshot.queryParamMap.get('task')).toBe('applications')
    await component.load()
    expect(component.task()).toBe('applications')
    await component.applicationNavigation.finish([])
    expect(router.navigateByUrl).toHaveBeenCalledWith('/chat')
  })
  it('opens the independent personal page for members without changing organization progress', async () => {
    context.update((value) => ({ ...value, canManageApplications: false, applications: null }))
    const component = await create()
    expect(component.task()).toBe('bosi')
    expect(router.navigate).toHaveBeenLastCalledWith(['bosi'], {
      relativeTo: route,
      queryParams: { returnUrl: '/settings/general' },
      replaceUrl: true
    })
    expect(entry.saveApplications).not.toHaveBeenCalled()
  })
  it('returns to the original destination after Bosi without repeating completed menu learning', async () => {
    context.update((value) => ({ ...value, applications: { ...value.applications, status: 'completed' } }))
    const component = await create()
    expect(component.task()).toBe('bosi')
    expect(router.navigate).not.toHaveBeenCalledWith(['/chat'], expect.anything())
    context.update((value) => ({ ...value, bosiState: 'completed' }))
    await component.advance()
    expect(component.task()).toBeNull()
    expect(router.navigateByUrl).toHaveBeenCalledWith('/settings/general')
    expect(context().personal.menu.status).toBe('completed')
  })
  it('resumes the Bosi draft on a direct page refresh without rewriting it', async () => {
    route.snapshot.firstChild = { routeConfig: { path: 'bosi' } }
    context.update((value) => ({
      ...value,
      applications: { ...value.applications, status: 'completed' },
      personal: { ...value.personal, bosi: { ...value.personal.bosi, step: 'capabilities', modelId: 'saved-model' } }
    }))
    const component = await create()
    expect(component.task()).toBe('bosi')
    expect(router.navigate).not.toHaveBeenCalled()
    expect(context().personal.bosi.modelId).toBe('saved-model')
    expect(entry.saveBosi).not.toHaveBeenCalled()
  })
  it('rechecks responsibility when navigating to a different entry page', async () => {
    const component = await create()
    route.snapshot.firstChild = { routeConfig: { path: 'bosi' } }
    events.next(new NavigationEnd(1, '/organization/setup/bosi', '/organization/setup/bosi'))
    await flush()
    expect(component.task()).toBe('applications')
    expect(router.navigate).toHaveBeenLastCalledWith(['applications'], expect.objectContaining({ replaceUrl: true }))
  })
})
