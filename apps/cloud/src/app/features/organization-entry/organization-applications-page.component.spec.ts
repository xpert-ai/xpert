import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, of, Subject, throwError } from 'rxjs'
import { Store } from '@cloud/app/@core/state'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'
import { By } from '@angular/platform-browser'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { ApplicationManagementHostComponent } from '@cloud/app/@shared/applications/application-management-host.component'
import { ApplicationViewApi } from '@cloud/app/@shared/applications/application-view-api'
import { ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension/view-client-command-registry.service'
import { flushRemoteEntry } from '@cloud/app/@shared/view-extension/renderers/remote-component-test-utils'
import { OrganizationEntryComponent } from './organization-entry.component'
import { OrganizationApplicationsPageComponent } from './organization-applications-page.component'

describe('organization application page', () => {
  const initial = URL.createObjectURL
  const revoke = URL.revokeObjectURL
  const manifest = {
    key: 'platform.application-management__setup',
    title: { en_US: 'Applications' },
    slot: 'organization.applications',
    view: {
      type: 'remote_component',
      runtime: 'react',
      protocolVersion: 1,
      component: { isolation: 'iframe', entry: 'application-management' }
    },
    clientCommands: [{ key: 'finished' }, { key: 'integrations' }]
  }
  const context = signal({ organization: { id: 'one' }, canManageApplications: true })
  const api = { manifest: jest.fn(), getRemoteComponentEntry: jest.fn(() => of('<main>directory</main>')) }
  const advance = jest.fn()
  const applications = { refreshResources: jest.fn(), getDetail: jest.fn() }
  function host(fixture: ReturnType<typeof TestBed.createComponent<OrganizationApplicationsPageComponent>>) {
    const target = fixture.debugElement.query(By.directive(ApplicationManagementHostComponent))
    return {
      component: target.injector.get(ApplicationManagementHostComponent),
      registry: target.injector.get(ViewClientCommandRegistry)
    }
  }
  beforeEach(async () => {
    jest.clearAllMocks()
    context.set({ organization: { id: 'one' }, canManageApplications: true })
    api.manifest.mockReturnValue(of(manifest))
    URL.createObjectURL = jest.fn(() => 'blob:apps')
    URL.revokeObjectURL = jest.fn()
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), OrganizationApplicationsPageComponent],
      providers: [
        { provide: PluginApplicationService, useValue: applications },
        { provide: Store, useValue: { selectedOrganization$: new BehaviorSubject({ id: 'one' }) } },
        { provide: OrganizationEntryComponent, useValue: { entry: { context }, task: () => 'applications', advance } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ app: 'example:demo' })) } }
      ]
    })
      .overrideComponent(OrganizationApplicationsPageComponent, {
        set: { providers: [{ provide: PluginApplicationService, useValue: applications }] }
      })
      .overrideComponent(ApplicationManagementHostComponent, {
        set: {
          providers: [
            { provide: ApplicationViewApi, useValue: api },
            { provide: ViewExtensionApiService, useExisting: ApplicationViewApi },
            { provide: ApplicationScopeService, useValue: { key: signal('scope') } },
            { provide: PluginRuntimeRestartService, useValue: { canRestart: () => true } },
            ViewClientCommandRegistry
          ]
        }
      })
      .compileComponents()
  })
  afterEach(() => {
    jest.restoreAllMocks()
    TestBed.resetTestingModule()
    URL.createObjectURL = initial
    URL.revokeObjectURL = revoke
  })
  it('mounts an isolated application frame and keeps it through same-org hydration', async () => {
    const fixture = TestBed.createComponent(OrganizationApplicationsPageComponent)
    await flushRemoteEntry(fixture)
    const root: HTMLElement = fixture.nativeElement
    const frame = root.querySelector('iframe')
    expect(frame).toBeTruthy()
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(host(fixture).component.query().selectionId).toBe('example:demo')
    context.set({ organization: { id: 'one' }, canManageApplications: true })
    await flushRemoteEntry(fixture)
    expect(root.querySelector('iframe')).toBe(frame)
    expect(api.getRemoteComponentEntry).toHaveBeenCalledTimes(1)
    const registry = host(fixture).registry
    await registry.execute(
      'finished',
      {},
      { hostType: 'organization', hostId: 'one', viewKey: manifest.key, manifest: host(fixture).component.manifest() }
    )
    expect(advance).toHaveBeenCalledTimes(1)
    context.set({ organization: { id: 'one' }, canManageApplications: false })
    await flushRemoteEntry(fixture)
    expect(root.querySelector('iframe')).toBeNull()
  })
  it('opens the fixed integration settings route only for the active organization', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null)
    const fixture = TestBed.createComponent(OrganizationApplicationsPageComponent)
    await flushRemoteEntry(fixture)
    expect(host(fixture).component.query().parameters.integrationSettings).toBe(true)
    const registry = host(fixture).registry
    const ctx = {
      hostType: 'organization',
      hostId: 'one',
      viewKey: manifest.key,
      manifest: host(fixture).component.manifest()
    }
    await registry.execute('integrations', { path: '/other' }, ctx)
    expect(open).toHaveBeenCalledWith('/settings/integration', '_blank', 'noopener,noreferrer')
    context.set({ organization: { id: 'two' }, canManageApplications: true })
    fixture.detectChanges()
    expect(await registry.execute('integrations', {}, ctx)).toEqual({ success: false })
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('refreshes the resource lists and rejects a cross-scope credential editor or a runtime restart', async () => {
    const fixture = TestBed.createComponent(OrganizationApplicationsPageComponent)
    await flushRemoteEntry(fixture)
    const { component, registry } = host(fixture)
    const ctx = { hostType: 'organization', hostId: 'one', viewKey: manifest.key, manifest: component.manifest() }
    await registry.execute('changed', {}, ctx)
    expect(applications.refreshResources).toHaveBeenCalledTimes(1)
    expect(
      await registry.execute(
        'advanced',
        { pluginName: 'pkg', appName: 'app', installationScope: 'personal', toolsetKey: 'tool' },
        ctx
      )
    ).toEqual({ success: false })
    expect(applications.getDetail).not.toHaveBeenCalled()
    expect(await registry.execute('restart', {}, ctx)).toEqual({ success: false })
  })
  it('keeps an unsupported single-app target out of the directory and lets the user close it', async () => {
    const fixture = TestBed.createComponent(ApplicationManagementHostComponent)
    fixture.componentRef.setInput('hostId', 'pkg:demo')
    fixture.componentRef.setInput('mode', 'single')
    fixture.componentRef.setInput('application', { pluginName: 'pkg', appName: 'demo', installationScope: 'tenant' })
    const closed = jest.fn()
    fixture.componentInstance.finished.subscribe(closed)
    fixture.detectChanges()
    expect(api.manifest).not.toHaveBeenCalled()
    const root: HTMLElement = fixture.nativeElement
    root.querySelectorAll('button')[1].click()
    expect(closed).toHaveBeenCalledWith(false)
  })
  it('offers a retry when the application view is missing', async () => {
    api.manifest.mockReturnValueOnce(throwError(() => ({ status: 404 })))
    const fixture = TestBed.createComponent(OrganizationApplicationsPageComponent)
    await flushRemoteEntry(fixture)
    const root: HTMLElement = fixture.nativeElement
    expect(root.querySelector('iframe')).toBeNull()
    expect(api.getRemoteComponentEntry).not.toHaveBeenCalled()
    root.querySelector('button')!.click()
    await flushRemoteEntry(fixture)
    expect(api.manifest).toHaveBeenCalledTimes(2)
    expect(root.querySelector('iframe')).toBeTruthy()
  })
  it('cancels stale manifest lookups when switching organizations', async () => {
    const pending = new Subject()
    api.manifest.mockReturnValueOnce(pending)
    const fixture = TestBed.createComponent(OrganizationApplicationsPageComponent)
    fixture.detectChanges()
    context.set({ organization: { id: 'two' }, canManageApplications: true })
    await flushRemoteEntry(fixture)
    pending.next({ ...manifest, key: 'stale' })
    expect(api.manifest).toHaveBeenLastCalledWith('two', 'organization')
    expect(host(fixture).component.manifest()?.key).toBe(manifest.key)
  })
})
