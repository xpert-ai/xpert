import { OnboardingProgressService } from '@cloud/app/@core/services/onboarding-progress.service'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, of, Subject, throwError } from 'rxjs'
import type {
  PluginApplicationCatalogItem,
  SetupApplicationCatalogItem,
  PluginApplicationScope
} from '@xpert-ai/contracts'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { Store } from '@cloud/app/@core/state'
import { SetupApplicationsService } from '@cloud/app/@core/services/setup-applications.service'
import { SetupApplicationsComponent } from './setup-applications.component'
import { SetupApplicationCoordinator } from '@cloud/app/@core/services/setup-application-coordinator.service'
import { Component, input, output, signal } from '@angular/core'
import { ApplicationSetupInlineComponent } from './app-setup-inline.component'
import { By } from '@angular/platform-browser'
import { Dialog } from '@angular/cdk/dialog'
import { ZardAlertDialogService } from '@xpert-ai/headless-ui'
import { ToastrService, XpertToolsetService } from '@cloud/app/@core'
import { PluginAPIService } from '@cloud/app/@core/state'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { SetupApplicationsPageComponent } from '@cloud/app/onboarding/apps/setup-applications.component'
import { APPLICATION_SETUP_NAVIGATION, ApplicationSetupNavigation } from './application-setup-navigation'

@Component({ standalone: true, selector: 'xp-application-setup-inline', template: '<p>Configuration</p>' })
class InlineSetupStub {
  readonly refreshVersion = input(0)
  readonly busyChange = output<boolean>()
}

function item(name: string, scope: PluginApplicationScope = 'organization'): SetupApplicationCatalogItem {
  const application: PluginApplicationCatalogItem = {
    application: {
      id: name,
      pluginName: 'fixture',
      appName: name,
      displayName: name,
      scope,
      assistantTemplateKey: 'assistant',
      config: {
        scope,
        assistantTemplateKey: 'assistant',
        workspace: { mode: 'dedicated', name },
        entry: { type: 'assistant-chat' }
      }
    },
    marketplace: { tags: [] },
    status: { appId: name, status: 'not_installed' }
  }
  return { id: name, pluginName: 'fixture', appName: name, displayName: name, availability: 'available', application }
}

describe('application onboarding catalog', () => {
  const coordinator = {
    progress: signal({}),
    completedRevision: signal(0),
    applicationRevisions: signal<Record<string, number>>({}),
    resume: jest.fn(),
    start: jest.fn(),
    configure: jest.fn(),
    prepare: jest.fn(),
    acceptStatus: jest.fn()
  }
  const applications = { getCatalog: jest.fn(), initialize: jest.fn() }
  const setup = { context: jest.fn(), catalog: applications.getCatalog }
  const store = {
    user: { id: 'user', tenantId: 'tenant' },
    hasPermission: jest.fn(),
    hasFeatureEnabled: jest.fn(),
    selectedOrganization$: new BehaviorSubject({ id: 'default', name: 'Default organization' }),
    activeScope: { level: 'organization', organizationId: 'default' }
  }
  const route = { snapshot: { queryParamMap: convertToParamMap({}) } }
  beforeEach(async () => {
    jest.clearAllMocks()
    store.hasPermission.mockReturnValue(true)
    store.hasFeatureEnabled.mockReturnValue(true)
    coordinator.progress.set({})
    coordinator.completedRevision.set(0)
    coordinator.applicationRevisions.set({})
    sessionStorage.clear()
    applications.getCatalog.mockReturnValue(of([item('Contracts')]))
    setup.context.mockReturnValue(of({ organization: { id: 'default', name: 'Default organization' } }))
    store.activeScope = { level: 'organization', organizationId: 'default' }
    route.snapshot.queryParamMap = convertToParamMap({})
    await TestBed.configureTestingModule({
      imports: [SetupApplicationsComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: OnboardingProgressService,
          useValue: {
            restore: jest.fn().mockResolvedValue({ step: 'apps' }),
            finish: jest.fn().mockResolvedValue({ step: 'complete' })
          }
        },
        provideRouter([]),
        { provide: ActivatedRoute, useValue: route },
        { provide: PluginApplicationService, useValue: applications },
        { provide: SetupApplicationsService, useValue: setup },
        { provide: Store, useValue: store }
      ]
    })
      .overrideComponent(SetupApplicationsComponent, {
        remove: { imports: [ApplicationSetupInlineComponent], providers: [SetupApplicationCoordinator] },
        add: {
          imports: [InlineSetupStub],
          providers: [{ provide: SetupApplicationCoordinator, useValue: coordinator }]
        }
      })
      .compileComponents()
  })

  function organizationNavigation() {
    const navigation: ApplicationSetupNavigation = {
      current: () => null,
      busy: () => false,
      completed: () => false,
      select: jest.fn().mockResolvedValue(undefined),
      finish: jest.fn().mockResolvedValue(undefined),
      defer: jest.fn().mockResolvedValue(undefined)
    }
    TestBed.configureTestingModule({ providers: [{ provide: APPLICATION_SETUP_NAVIGATION, useValue: navigation }] })
    return { navigation }
  }

  it('filters locally by feature and status without changing the selected app or the organization totals', async () => {
    const { navigation } = organizationNavigation()
    const current = item('Current')
    const ready = item('Ready')
    ready.application.status.status = 'ready'
    ready.application.application.config.presentation = {
      features: [{ key: 'trace', title: 'Request tracing', description: 'Review call history' }]
    }
    const unavailable = item('Unavailable')
    unavailable.availability = 'unavailable'
    const installable: SetupApplicationCatalogItem = {
      ...item('Installable'),
      application: undefined,
      availability: 'installable'
    }
    applications.getCatalog.mockReturnValue(of([current, ready, unavailable, installable]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const component = fixture.componentInstance
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('z-search-input')).not.toBeNull()
    expect(fixture.nativeElement.querySelectorAll('button[z-button][data-setup-app]')).toHaveLength(4)
    component.search.setValue('  TRACING ')
    fixture.detectChanges()
    expect(component.filtered()).toEqual([ready])
    expect(fixture.nativeElement.textContent).toContain('XP.EntryOnboarding.OutsideResults')
    component.search.setValue('call history')
    expect(component.filtered()).toEqual([ready])
    component.statusFilter.set('pending')
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('XP.Onboarding.NoMatchingApplications')
    expect(component.readyCount()).toBe(1)
    expect(component.canFinish()).toBe(true)
    component.search.setValue('')
    for (const [filter, match] of [
      ['pending', current],
      ['ready', ready],
      ['unavailable', unavailable],
      ['installable', installable]
    ] as const) {
      component.statusFilter.set(filter)
      expect(component.filtered()).toEqual([match])
    }
    component.clearFilters()
    expect(component.installed()).toHaveLength(3)
    expect(component.uninstalled()).toEqual([installable])
    expect(component.selected()).toBe(current)
    expect(navigation.select).not.toHaveBeenCalled()
    expect(applications.getCatalog).toHaveBeenCalledTimes(1)
  })

  it('can return to the directory and reopen the active app without reloading or writing progress', async () => {
    const { navigation } = organizationNavigation()
    const current = item('Current')
    applications.getCatalog.mockReturnValue(of([current]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const component = fixture.componentInstance
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    const panel = fixture.nativeElement.querySelector('xp-application-setup-inline')
    expect(panel).not.toBeNull()
    for (let visit = 0; visit < 2; visit++) {
      expect(component.showDetail()).toBe(false)
      await component.selectApplication(current)
      fixture.detectChanges()
      expect(component.showDetail()).toBe(true)
      expect(fixture.nativeElement.querySelector('xp-application-setup-inline')).toBe(panel)
      component.showDirectory()
      fixture.detectChanges()
    }
    expect(navigation.select).not.toHaveBeenCalled()
    expect(applications.getCatalog).toHaveBeenCalledTimes(1)
  })

  it('distinguishes a loading or failed catalog from a confirmed empty directory', async () => {
    const { navigation } = organizationNavigation()
    navigation.completed = () => true
    const catalog = new Subject<SetupApplicationCatalogItem[]>()
    applications.getCatalog.mockReturnValueOnce(catalog)
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const component = fixture.componentInstance
    fixture.detectChanges()
    expect(component.canFinish()).toBe(false)
    expect(fixture.nativeElement.textContent).toContain('XP.EntryOnboarding.LoadStatus')
    catalog.error(new Error('Catalog offline'))
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('XP.EntryOnboarding.UnknownStatus')
    expect(component.canFinish()).toBe(false)
    expect(fixture.nativeElement.querySelector('footer button:last-child').disabled).toBe(true)
    applications.getCatalog.mockReturnValueOnce(of([]))
    await component.retryReadOrSelection()
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('XP.EntryOnboarding.EmptyDirectory')
    expect(component.catalogFailed()).toBe(false)
    expect(component.canFinish()).toBe(true)
    expect(navigation.finish).not.toHaveBeenCalled()
  })

  it('opens organization application details directly without a second selection or initialization', async () => {
    const { navigation } = organizationNavigation()
    const catalog = [item('First'), item('Second')]
    applications.getCatalog.mockReturnValue(of(catalog))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    await fixture.componentInstance.load()
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('xp-application-setup-inline')).not.toBeNull()
    await fixture.componentInstance.selectApplication(catalog[1])
    fixture.detectChanges()
    expect(navigation.select).toHaveBeenCalledWith({ pluginName: 'fixture', appName: 'Second' })
    expect(fixture.nativeElement.querySelector('#application-detail-title').textContent).toContain('Second')
    expect(fixture.nativeElement.querySelectorAll('fieldset:not(.hidden) xp-application-setup-inline')).toHaveLength(1)
    expect(fixture.nativeElement.textContent).not.toContain('XP.EntryOnboarding.SelectApplication')
    expect(coordinator.start).not.toHaveBeenCalled()
    expect(coordinator.prepare).not.toHaveBeenCalled()
    expect(fixture.componentInstance.canFinish()).toBe(false)
  })

  it('coalesces rapid browsing, skips duplicate clicks and waits for the latest selection before finishing', async () => {
    const { navigation } = organizationNavigation()
    let release: () => void
    const select = jest.spyOn(navigation, 'select')
    select.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)))
    const catalog = [item('First'), item('Second'), item('Third')]
    catalog[0].application.status.status = 'ready'
    applications.getCatalog.mockReturnValue(of(catalog))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const component = fixture.componentInstance
    await component.load()
    await component.selectApplication(catalog[0])
    expect(select).not.toHaveBeenCalled()
    const writes = [1, 2, 0, 0].map((index) => component.selectApplication(catalog[index]))
    expect(component.selected()?.appName).toBe('First')
    expect(select).toHaveBeenCalledTimes(1)
    const finish = component.enterOrganization()
    expect(navigation.finish).not.toHaveBeenCalled()
    component.prepareApplication(catalog[1])
    expect(coordinator.prepare).not.toHaveBeenCalled()
    release()
    await Promise.all(writes)
    expect(await finish).toBe(true)
    expect(select.mock.calls.map(([app]) => app.appName)).toEqual(['Second', 'First'])
    expect(navigation.finish).toHaveBeenCalledTimes(1)
  })

  it('does not persist the automatic fallback if a refresh removes the selected app during a save', async () => {
    const { navigation } = organizationNavigation()
    let release: () => void
    const select = jest.spyOn(navigation, 'select')
    select.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)))
    const catalog = [item('First'), item('Second'), item('Third')]
    applications.getCatalog.mockReturnValue(of(catalog))
    const component = TestBed.createComponent(SetupApplicationsComponent).componentInstance
    await component.load()
    const writes = [component.selectApplication(catalog[1]), component.selectApplication(catalog[2])]
    applications.getCatalog.mockReturnValue(of([catalog[0]]))
    await component.load('recheck')
    release()
    await Promise.all(writes)
    expect(component.selected()?.appName).toBe('First')
    expect(select).toHaveBeenCalledTimes(1)
    expect(component.selectionError()).toBeNull()
  })

  it('keeps the latest panel on conflict and only retries the selection on request', async () => {
    const { navigation } = organizationNavigation()
    const select = jest.spyOn(navigation, 'select').mockRejectedValueOnce(new Error('Revision conflict'))
    const catalog = [item('First'), item('Second'), item('Third')]
    catalog[0].application.status.status = 'ready'
    applications.getCatalog.mockReturnValue(of(catalog))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const component = fixture.componentInstance
    fixture.detectChanges()
    await component.load()
    await Promise.all([component.selectApplication(catalog[1]), component.selectApplication(catalog[2])])
    fixture.detectChanges()
    expect(component.selectionError()).toContain('Revision conflict')
    expect(component.selected()?.appName).toBe('Third')
    expect(select).toHaveBeenCalledTimes(1)
    expect(await component.enterOrganization()).toBe(false)
    expect(navigation.finish).not.toHaveBeenCalled()
    applications.getCatalog.mockClear()
    await component.retryReadOrSelection()
    expect(select).toHaveBeenLastCalledWith({ pluginName: 'fixture', appName: 'Third' })
    expect(component.selectionError()).toBeNull()
    expect(applications.getCatalog).not.toHaveBeenCalled()
  })

  it('drops queued browsing when leaving the current organization', async () => {
    const { navigation } = organizationNavigation()
    let release: () => void
    const select = jest.spyOn(navigation, 'select')
    select.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)))
    const catalog = [item('First'), item('Second'), item('Third')]
    applications.getCatalog.mockReturnValue(of(catalog))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const component = fixture.componentInstance
    await component.load()
    const writes = [component.selectApplication(catalog[1]), component.selectApplication(catalog[2])]
    fixture.destroy()
    release()
    await Promise.all(writes)
    expect(select).toHaveBeenCalledTimes(1)
  })

  it('finishes with ready applications without requiring every browsed app to be initialized', async () => {
    const { navigation } = organizationNavigation()
    const ready = item('Contracts')
    ready.application.status.status = 'ready'
    const pending = item('Pending')
    applications.getCatalog.mockReturnValue(of([ready, pending]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    await fixture.componentInstance.load()
    await fixture.componentInstance.selectApplication(pending)
    expect(fixture.componentInstance.canFinish()).toBe(true)
    await fixture.componentInstance.enterOrganization()
    expect(navigation.finish).toHaveBeenCalledWith([{ pluginName: 'fixture', appName: 'Contracts' }])
    expect(TestBed.inject(OnboardingProgressService).finish).not.toHaveBeenCalled()
  })

  it('opens plugin management separately and rechecks an unavailable application without installing it', async () => {
    const { navigation } = organizationNavigation()
    const dashboard = item('Dashboard')
    dashboard.pluginName = '@example/dashboard'
    dashboard.application.status.status = 'ready'
    applications.getCatalog.mockReturnValue(
      of([{ ...dashboard, availability: 'unavailable', errorMessage: 'Conflict' }])
    )
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.detectChanges()
    await fixture.componentInstance.load()
    fixture.detectChanges()
    const component = fixture.componentInstance
    const section = fixture.nativeElement.querySelector('#application-configuration')
    expect(section.textContent).toContain('Conflict')
    expect(section.textContent).toContain('XP.Onboarding.ApplicationUnavailable')
    expect(section.textContent).not.toContain('XP.Onboarding.InstallApplication')
    const link = section.querySelector('a')
    expect(link.target).toBe('_blank')
    const url = new URL(link.href)
    expect(url.pathname).toBe('/plugins')
    expect(url.searchParams.get('search')).toBe(dashboard.pluginName)
    expect(component.readyCount()).toBe(0)
    expect(await component.enterOrganization()).toBe(false)
    expect(navigation.finish).not.toHaveBeenCalled()
    applications.getCatalog.mockReturnValue(of([dashboard]))
    const recheck = jest.spyOn(component, 'load')
    expect(section.querySelector('button').disabled).toBe(false)
    section.querySelector('button').click()
    expect(recheck).toHaveBeenCalledWith('recheck')
    await recheck.mock.results[0].value
    fixture.detectChanges()
    expect(coordinator.resume).toHaveBeenLastCalledWith(dashboard, 'recheck')
    expect(component.readyCount()).toBe(1)
    expect(section.querySelector('[role="alert"]')).toBeNull()
    expect(section.querySelector('xp-application-setup-inline')).not.toBeNull()
    expect(coordinator.prepare).not.toHaveBeenCalled()
    expect(applications.initialize).not.toHaveBeenCalled()
    expect(navigation.defer).not.toHaveBeenCalled()
  })

  it('keeps a failed plugin recheck read-only when retrying the catalog request', async () => {
    organizationNavigation()
    const dashboard = item('Dashboard')
    applications.getCatalog
      .mockReturnValueOnce(of([{ ...dashboard, availability: 'unavailable' }]))
      .mockReturnValueOnce(throwError(() => new Error('Network error')))
      .mockReturnValue(of([dashboard]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    await fixture.componentInstance.load('recheck')
    fixture.detectChanges()
    const retry = fixture.nativeElement.querySelector('[role="alert"] button')
    expect(retry.textContent).toContain('XP.Onboarding.ApplicationRetry')
    retry.click()
    await fixture.whenStable()
    expect(coordinator.resume).toHaveBeenLastCalledWith(dashboard, 'recheck')
    expect(fixture.componentInstance.error()).toBeNull()
    expect(coordinator.prepare).not.toHaveBeenCalled()
    expect(applications.initialize).not.toHaveBeenCalled()
  })

  it('keeps plugin management reachable when activation is pending but no setup is running', async () => {
    organizationNavigation()
    const dashboard = item('Dashboard')
    dashboard.application.status.status = 'ready'
    applications.getCatalog.mockReturnValue(of([{ ...dashboard, availability: 'activating' }]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    const section = fixture.nativeElement.querySelector('#application-configuration')
    expect(section.querySelector('a')).not.toBeNull()
    expect(section.textContent).toContain('XP.Onboarding.RecheckPlugins')
    expect(section.textContent).toContain('XP.Onboarding.ApplicationActivationPending')
    expect(section.textContent).toContain('XP.Onboarding.ContinueApplicationSetup')
    expect(fixture.componentInstance.readyCount()).toBe(0)
    coordinator.progress.set({ Dashboard: { stage: 'activating', busy: true } })
    fixture.detectChanges()
    expect(section.querySelector('a')).toBeNull()
    expect(section.textContent).not.toContain('XP.Onboarding.RecheckPlugins')
  })

  it('offers a recheck and administrator guidance without plugin page access', async () => {
    organizationNavigation()
    store.hasPermission.mockReturnValue(false)
    applications.getCatalog.mockReturnValue(of([{ ...item('Blocked'), availability: 'unavailable' }]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    const section = fixture.nativeElement.querySelector('#application-configuration')
    expect(section.querySelector('a')).toBeNull()
    expect(section.textContent).toContain('XP.EntryOnboarding.ContactPluginAdmin')
    expect(section.textContent).toContain('XP.Onboarding.RecheckPlugins')
  })

  it('counts and submits only initialized applications with available plugins', async () => {
    const { navigation } = organizationNavigation()
    const catalog = (['available', 'unavailable', 'activating', 'installable'] as const).map((availability) => {
      const entry = item(availability)
      entry.application.status.status = 'ready'
      return { ...entry, availability }
    })
    applications.getCatalog.mockReturnValue(of(catalog))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const component = fixture.componentInstance
    await component.load()
    expect(component.readyCount()).toBe(1)
    expect(component.canFinish()).toBe(true)
    await component.enterOrganization()
    expect(navigation.finish).toHaveBeenCalledWith([{ pluginName: 'fixture', appName: 'available' }])
  })

  it('defers only through the organization flow without completing setup', async () => {
    const { navigation } = organizationNavigation()
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    await fixture.componentInstance.load()
    expect(fixture.componentInstance.canFinish()).toBe(false)
    await fixture.componentInstance.deferApplications()
    expect(navigation.defer).toHaveBeenCalledTimes(1)
    expect(navigation.finish).not.toHaveBeenCalled()
    expect(TestBed.inject(OnboardingProgressService).finish).not.toHaveBeenCalled()
  })

  it('retains the requested application when revisiting models and finishing setup', async () => {
    const target = '/explore/apps/review?plugin=%40xpert-ai%2Freview&setup=1'
    route.snapshot.queryParamMap = convertToParamMap({ returnUrl: target })
    const component = TestBed.createComponent(SetupApplicationsComponent).componentInstance
    const router = TestBed.inject(Router)
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true)
    const navigateByUrl = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true)
    await component.changeStep(1)
    expect(navigate).toHaveBeenCalledWith(['/onboarding/models'], { queryParams: { returnUrl: target } })
    await component.enterOrganization()
    expect(TestBed.inject(OnboardingProgressService).finish).toHaveBeenCalledTimes(1)
    expect(navigateByUrl).toHaveBeenCalledWith(target)
  })

  it('selects installed applications into the inline panel without automatically initializing', async () => {
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.detectChanges()
    await fixture.componentInstance.load()
    fixture.detectChanges()
    expect(applications.getCatalog).toHaveBeenCalledWith()
    expect(fixture.nativeElement.querySelectorAll('[data-setup-app]')).toHaveLength(1)
    expect(fixture.nativeElement.querySelector('#application-detail-title').textContent).toContain('Contracts')
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    fixture.nativeElement.querySelector('[data-setup-app]').click()
    expect(coordinator.start).not.toHaveBeenCalled()
    expect(fixture.nativeElement.querySelector('xp-application-setup-inline')).not.toBeNull()
    expect(navigate).not.toHaveBeenCalled()
    fixture.componentInstance.search.setValue('missing')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelectorAll('[data-setup-app]')).toHaveLength(0)
  })

  it.each([false, true])('offers uninstalled applications from the shared catalog (embedded=%s)', async (embedded) => {
    if (!embedded) organizationNavigation()
    const recommendation: SetupApplicationCatalogItem = {
      id: 'plugin:external',
      pluginName: 'plugin',
      appName: 'external',
      displayName: 'External app',
      availability: 'installable'
    }
    applications.getCatalog.mockReturnValue(of([item('Installed'), recommendation]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.componentRef.setInput('embedded', embedded)
    fixture.detectChanges()
    await fixture.componentInstance.load()
    fixture.detectChanges()
    const cards = fixture.nativeElement.querySelectorAll('[data-setup-app]')
    expect(cards).toHaveLength(2)
    expect(cards[1].textContent).toContain('External app')
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    if (embedded) {
      cards[1].querySelector('button').click()
      expect(coordinator.start).toHaveBeenCalledWith(recommendation)
    } else {
      await fixture.componentInstance.selectApplication(recommendation)
      fixture.detectChanges()
      expect(fixture.nativeElement.querySelector('#application-detail-title').textContent).toContain('External app')
      fixture.nativeElement.querySelector('#application-configuration button').click()
      expect(coordinator.prepare).toHaveBeenCalledWith(recommendation)
      expect(coordinator.start).not.toHaveBeenCalled()
    }
    expect(navigate).not.toHaveBeenCalled()
    expect(applications.initialize).not.toHaveBeenCalled()
  })

  it('reloads authoritative installation status instead of importing the old plugin completion state', async () => {
    const ready = item('Contracts')
    ready.application!.status.status = 'ready'
    applications.getCatalog.mockReturnValue(of([ready]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    await fixture.componentInstance.load()
    expect(fixture.componentInstance.readyCount()).toBe(1)
    expect(applications.initialize).not.toHaveBeenCalled()
  })

  it('separates plugin installation from initialization and keeps the selected panel across search', async () => {
    const ready = item('Ready')
    ready.application!.status.status = 'ready'
    applications.getCatalog.mockReturnValue(
      of([
        item('Pending'),
        ready,
        {
          id: 'fixture:external',
          pluginName: 'fixture',
          appName: 'external',
          displayName: 'External',
          availability: 'installable'
        }
      ])
    )
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    await fixture.componentInstance.load()
    fixture.detectChanges()
    expect(fixture.componentInstance.installed().map((app) => app.appName)).toEqual(['Pending', 'Ready'])
    expect(fixture.componentInstance.uninstalled().map((app) => app.appName)).toEqual(['external'])
    expect(fixture.componentInstance.statusLabel(ready)).toBe('XP.Onboarding.ApplicationInitialized')
    const selected = fixture.componentInstance.selectedKey()
    fixture.componentInstance.search.setValue('External')
    fixture.detectChanges()
    expect(fixture.componentInstance.selectedKey()).toBe(selected)
    expect(fixture.componentInstance.panels()).toHaveLength(1)
  })

  it('allows returning only to the model step, and blocks it during active setup', async () => {
    const fixture = TestBed.createComponent(SetupApplicationsPageComponent)
    fixture.detectChanges()
    const directory = fixture.debugElement.query(By.directive(SetupApplicationsComponent))
      .componentInstance as SetupApplicationsComponent
    await directory.load()
    fixture.detectChanges()
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    const steps = fixture.nativeElement.querySelectorAll('[role="tab"]')
    steps[0].click()
    expect(navigate).not.toHaveBeenCalled()
    steps[1].click()
    expect(navigate).toHaveBeenCalledWith(['/onboarding/models'], { queryParams: {} })
    directory.setPanelBusy('fixture', true)
    directory.changeStep(1)
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('binds real organization forms immediately and retains unfinished input when switching', async () => {
    const { navigation } = organizationNavigation()
    let release: () => void
    jest.spyOn(navigation, 'select').mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)))
    const catalog = [item('First'), item('Second')]
    catalog[0].application.application.config.presentation = {
      initializationSteps: ['Prepare workspace', 'Publish assistant'],
      dataScope: 'Organization only',
      longDescription: 'Details behind the disclosure',
      features: [{ key: 'overview', title: 'Timeline' }]
    }
    applications.getCatalog.mockReturnValue(of(catalog))
    const getDetail = jest.fn((_plugin: string, appName: string) =>
      of({
        ...catalog.find((entry) => entry.appName === appName)!.application,
        composition: [],
        preflight: {
          scope: 'organization',
          supported: true,
          canInitialize: true,
          primaryModelAvailable: true,
          modelRequirements: {},
          primaryModels: [],
          embeddingModels: [],
          visionModels: []
        }
      })
    )
    await TestBed.configureTestingModule({
      providers: [
        { provide: PluginApplicationService, useValue: { ...applications, getDetail } },
        { provide: PluginAPIService, useValue: { getPluginComponents: () => of({ items: [] }) } },
        {
          provide: ApplicationScopeService,
          useValue: { key: signal('tenant:default'), organizationName: signal('Default') }
        },
        { provide: ToastrService, useValue: { error: jest.fn(), success: jest.fn() } },
        { provide: ZardAlertDialogService, useValue: {} },
        { provide: Dialog, useValue: {} },
        { provide: XpertToolsetService, useValue: {} }
      ]
    })
      .overrideComponent(SetupApplicationsComponent, {
        remove: { imports: [InlineSetupStub] },
        add: { imports: [ApplicationSetupInlineComponent] }
      })
      .compileComponents()
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.detectChanges()
    await fixture.componentInstance.load()
    fixture.detectChanges()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    const first = fixture.debugElement.query(By.directive(ApplicationSetupInlineComponent))
      .componentInstance as ApplicationSetupInlineComponent
    expect(first.application()?.appName).toBe('First')
    const content = fixture.nativeElement.querySelector('xp-application-setup-inline')
    expect(content.querySelector('xp-application-setup-form').textContent).toContain('Organization only')
    expect(content.querySelector('ol').textContent).toContain('Prepare workspace')
    expect(content.querySelector('z-accordion-title').textContent).toContain('Timeline')
    expect(content.textContent).not.toContain('Details behind the disclosure')
    first.primaryModel.set({ model: 'unfinished-choice' })
    const saving = fixture.componentInstance.selectApplication(catalog[1])
    fixture.detectChanges()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    const panels = fixture.debugElement.queryAll(By.directive(ApplicationSetupInlineComponent))
    expect(
      panels.map((panel) => (panel.componentInstance as ApplicationSetupInlineComponent).application()?.appName)
    ).toEqual(['First', 'Second'])
    expect(fixture.nativeElement.querySelector('#application-detail-title').textContent).toContain('Second')
    release()
    await saving
    await fixture.componentInstance.selectApplication(catalog[0])
    fixture.detectChanges()
    expect(first.primaryModel()?.model).toBe('unfinished-choice')
    const firstElement = panels[0].nativeElement
    const second = panels[1].componentInstance as ApplicationSetupInlineComponent
    getDetail.mockClear()
    catalog[1].application.status.status = 'ready'
    applications.getCatalog.mockReturnValue(of([...catalog]))
    coordinator.applicationRevisions.set({ [fixture.componentInstance.itemKey(catalog[1])]: 1 })
    coordinator.completedRevision.update((revision) => revision + 1)
    fixture.detectChanges()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.directive(ApplicationSetupInlineComponent)).nativeElement).toBe(firstElement)
    expect(first.primaryModel()?.model).toBe('unfinished-choice')
    expect(second.isReady()).toBe(true)
    expect(fixture.componentInstance.readyCount()).toBe(1)
    expect(getDetail).toHaveBeenCalledTimes(1)
    expect(getDetail).toHaveBeenCalledWith('fixture', 'Second', 'organization')
    expect(applications.initialize).not.toHaveBeenCalled()
  })

  it('shows catalog failures and allows a retry without initializing any application', async () => {
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    applications.getCatalog.mockReturnValueOnce(throwError(() => new Error('Application catalog unavailable')))
    await fixture.componentInstance.load()
    expect(fixture.componentInstance.error()).toContain('Application catalog unavailable')
    expect(fixture.componentInstance.loading()).toBe(false)
    await fixture.componentInstance.load()
    expect(fixture.componentInstance.error()).toBeNull()
    expect(applications.initialize).not.toHaveBeenCalled()
  })

  it('shows restart progress without stale request errors or a retry action', async () => {
    const restarting: SetupApplicationCatalogItem = {
      id: 'plugin:external',
      pluginName: 'plugin',
      appName: 'external',
      displayName: 'External app',
      availability: 'installable',
      errorMessage: 'Http failure response: 500 Internal Server Error'
    }
    applications.getCatalog.mockReturnValue(of([restarting]))
    coordinator.progress.set({ [restarting.id]: { stage: 'restarting', busy: true } })
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.detectChanges()
    await fixture.componentInstance.load()
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('XP.Onboarding.ApplicationRestarting')
    expect(fixture.nativeElement.textContent).not.toContain(restarting.errorMessage)
    expect(fixture.nativeElement.querySelector('#application-configuration [role="alert"]')).toBeNull()
    expect(fixture.nativeElement.querySelector('#application-configuration button')).toBeNull()
  })

  it('loads organization applications in the embedded guide and links to the existing setup', async () => {
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.componentRef.setInput('embedded', true)
    fixture.componentRef.setInput('workspaceDataScope', 'user')
    fixture.detectChanges()
    await fixture.componentInstance.load()
    fixture.detectChanges()
    expect(setup.context).toHaveBeenCalled()
    expect(applications.getCatalog).toHaveBeenCalledWith()
    expect(fixture.nativeElement.querySelectorAll('article')).toHaveLength(1)
    expect(fixture.nativeElement.querySelector('footer')).toBeNull()
    expect(fixture.nativeElement.textContent).toContain('XP.Chat.Bosi.ApplicationsTitle')
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    fixture.nativeElement.querySelector('article button').click()
    expect(coordinator.start).toHaveBeenCalledWith(expect.objectContaining({ appName: 'Contracts' }))
    expect(navigate).not.toHaveBeenCalled()
    expect(applications.initialize).not.toHaveBeenCalled()
  })

  it.each(['other-organization', 'tenant'])(
    'does not load or initialize applications in the wrong scope (%s)',
    async (scope) => {
      store.activeScope = { level: scope === 'tenant' ? 'tenant' : 'organization', organizationId: 'other' }
      const fixture = TestBed.createComponent(SetupApplicationsComponent)
      fixture.componentRef.setInput('embedded', true)
      fixture.detectChanges()
      await fixture.whenStable()
      fixture.detectChanges()
      expect(applications.getCatalog).not.toHaveBeenCalled()
      expect(fixture.nativeElement.querySelector('article')).toBeNull()
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
      fixture.nativeElement.querySelector('button').click()
      expect(navigate).toHaveBeenCalledWith(['/onboarding/apps'], {
        queryParams: { returnTo: 'bosi', workspaceDataScope: 'shared' }
      })
      expect(store.activeScope.organizationId).toBe('other')
      expect(applications.initialize).not.toHaveBeenCalled()
    }
  )

  it('shows context lookup failures and retries without using the current organization as a fallback', async () => {
    setup.context.mockReturnValueOnce(throwError(() => new Error('Default organization unavailable')))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.componentRef.setInput('embedded', true)
    await fixture.componentInstance.load()
    expect(fixture.componentInstance.error()).toContain('Default organization unavailable')
    expect(applications.getCatalog).not.toHaveBeenCalled()
    await fixture.componentInstance.load()
    expect(fixture.componentInstance.error()).toBeNull()
    expect(applications.getCatalog).toHaveBeenCalledWith()
  })

  it('discards a catalog response after the organization changed', async () => {
    const pending = new Subject<SetupApplicationCatalogItem[]>()
    applications.getCatalog.mockReturnValue(pending)
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.componentRef.setInput('embedded', true)
    const load = fixture.componentInstance.load()
    await Promise.resolve()
    store.activeScope = { level: 'organization', organizationId: 'other' }
    pending.next([item('Contracts')])
    await load
    expect(fixture.componentInstance.items()).toEqual([])
    expect(fixture.componentInstance.requiresOrganizationSwitch()).toBe(true)
  })

  it('uses ready status and prevents navigation while Bosi is initializing', async () => {
    const ready = item('Contracts')
    ready.application!.status.status = 'ready'
    applications.getCatalog.mockReturnValue(of([ready]))
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    fixture.componentRef.setInput('embedded', true)
    await fixture.componentInstance.load()
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    await fixture.componentInstance.configureApplication(ready)
    expect(coordinator.configure).toHaveBeenCalledWith(ready)
    expect(navigate).not.toHaveBeenCalled()
    fixture.componentRef.setInput('disabled', true)
    fixture.componentInstance.configureApplication(ready)
    fixture.componentInstance.openDefaultOrganization()
    expect(coordinator.configure).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('returns from the default organization catalog to the Bosi guide', async () => {
    route.snapshot.queryParamMap = convertToParamMap({ returnTo: 'bosi', workspaceDataScope: 'user' })
    const fixture = TestBed.createComponent(SetupApplicationsComponent)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    await fixture.componentInstance.enterOrganization()
    expect(navigate).toHaveBeenCalledWith(['/chat/bosi'], {
      queryParams: { onboarding: 'bosi', workspaceDataScope: 'user' }
    })
  })
})
