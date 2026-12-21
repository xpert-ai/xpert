import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, of, Subject, throwError } from 'rxjs'
import { Store } from '@cloud/app/@core/state'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'
import { SetupApplicationsService } from '@cloud/app/@core/services/setup-applications.service'
import { SetupApplicationCoordinator } from '@cloud/app/@core/services/setup-application-coordinator.service'
import { ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension/view-client-command-registry.service'
import { flushRemoteEntry } from '@cloud/app/@shared/view-extension/renderers/remote-component-test-utils'
import { OrganizationEntryComponent } from './organization-entry.component'
import { OrganizationApplicationsPageComponent } from './organization-applications-page.component'
import { OrganizationApplicationsViewApi } from './organization-applications-view-api'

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
    clientCommands: [{ key: 'finished' }]
  }
  const context = signal({ organization: { id: 'one' }, canManageApplications: true })
  const api = { manifest: jest.fn(), getRemoteComponentEntry: jest.fn(() => of('<main>directory</main>')) }
  const advance = jest.fn()
  beforeEach(async () => {
    jest.clearAllMocks()
    context.set({ organization: { id: 'one' }, canManageApplications: true })
    api.manifest.mockReturnValue(of(manifest))
    URL.createObjectURL = jest.fn(() => 'blob:apps')
    URL.revokeObjectURL = jest.fn()
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), OrganizationApplicationsPageComponent],
      providers: [
        { provide: Store, useValue: { selectedOrganization$: new BehaviorSubject({ id: 'one' }) } },
        { provide: OrganizationEntryComponent, useValue: { entry: { context }, task: () => 'applications', advance } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ app: 'example:demo' })) } }
      ]
    })
      .overrideComponent(OrganizationApplicationsPageComponent, {
        set: {
          providers: [
            { provide: OrganizationApplicationsViewApi, useValue: api },
            { provide: ViewExtensionApiService, useExisting: OrganizationApplicationsViewApi },
            { provide: SetupApplicationsService, useValue: {} },
            { provide: SetupApplicationCoordinator, useValue: {} },
            ViewClientCommandRegistry
          ]
        }
      })
      .compileComponents()
  })
  afterEach(() => {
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
    expect(fixture.componentInstance.query().selectionId).toBe('example:demo')
    context.set({ organization: { id: 'one' }, canManageApplications: true })
    await flushRemoteEntry(fixture)
    expect(root.querySelector('iframe')).toBe(frame)
    expect(api.getRemoteComponentEntry).toHaveBeenCalledTimes(1)
    const registry = fixture.debugElement.injector.get(ViewClientCommandRegistry)
    await registry.execute(
      'finished',
      {},
      { hostType: 'organization', hostId: 'one', viewKey: manifest.key, manifest: fixture.componentInstance.manifest() }
    )
    expect(advance).toHaveBeenCalledTimes(1)
    context.set({ organization: { id: 'one' }, canManageApplications: false })
    await flushRemoteEntry(fixture)
    expect(root.querySelector('iframe')).toBeNull()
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
    expect(api.manifest).toHaveBeenLastCalledWith('two')
    expect(fixture.componentInstance.manifest()?.key).toBe(manifest.key)
  })
})
