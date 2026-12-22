import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { firstValueFrom } from 'rxjs'
import { API_PREFIX } from '@cloud/app/@core/state'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { ViewExtensionRouteService } from '@cloud/app/@core/services/view-extension-route.service'
import { ViewClientCommandRegistry } from '../view-extension/view-client-command-registry.service'
import { ApplicationDetailApi, ApplicationDetailHostComponent } from './application-detail-host.component'
jest.mock('../view-extension/renderers/remote-component-renderer.component', () => ({
  RemoteComponentRendererComponent: class {}
}))

describe('Marketplace application detail frame', () => {
  const base = API_PREFIX + '/plugin-applications/view/'
  const target = { pluginName: 'demo', appName: 'finance', installationScope: 'organization' }
  const key = 'platform.application-management__single'
  async function mount() {
    TestBed.configureTestingModule({
      imports: [ApplicationDetailHostComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: PluginRuntimeRestartService, useValue: {} },
        { provide: ViewExtensionRouteService, useValue: {} }
      ]
    }).overrideComponent(ApplicationDetailHostComponent, { set: { imports: [], template: '' } })
    const fixture = TestBed.createComponent(ApplicationDetailHostComponent)
    const http = TestBed.inject(HttpTestingController)
    const api = fixture.debugElement.injector.get(ApplicationDetailApi)
    const view = fixture.componentInstance
    fixture.componentRef.setInput('detail', {
      application: {
        id: 'finance',
        pluginName: 'demo',
        appName: 'finance',
        scope: 'organization',
        config: {
          scope: 'organization',
          presentation: { developer: 'publisher' },
          analyticsSetup: { recipes: { private: true } }
        }
      },
      status: {
        appId: 'finance',
        status: 'ready',
        initializationAccess: 'allowed',
        assistantSlug: 'trusted',
        workspaceId: 'workspace'
      },
      canUpdate: true,
      preflight: { primaryModels: [{ id: 'private' }] },
      composition: []
    })
    fixture.detectChanges()
    http
      .expectOne(base + 'manifest')
      .flush({ key, actions: [{ key: 'initialize' }, { key: 'update-progress' }, { key: 'update' }] })
    fixture.detectChanges()
    const commands = fixture.debugElement.injector.get(ViewClientCommandRegistry)
    const command = (payload: unknown, hostId = 'finance') =>
      commands.execute('detail', payload, { hostId, hostType: 'single', viewKey: key, manifest: view.manifest()! })
    return { api, http, view, command, fixture }
  }
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify()
    TestBed.resetTestingModule()
  })
  it('reuses page data and omits native and initialization resources', async () => {
    const { api, view } = await mount()
    expect(view.manifest()?.actions?.map((a) => a.key)).toEqual(['update-progress', 'update'])
    const { item } = await firstValueFrom(api.getViewData('single', 'finance'))
    expect(item.canOpen).toBe(true)
    expect(item.application.config).toEqual({ scope: 'organization', presentation: { developer: 'publisher' } })
    expect(item).not.toHaveProperty('preflight')
    expect(item.status).not.toHaveProperty('assistantSlug')
    expect(item.status).not.toHaveProperty('workspaceId')
  })
  it('focuses the isolated frame and requests button focus without submitting an update', async () => {
    const { view, fixture } = await mount()
    const frame = { focus: jest.fn(), scrollIntoView: jest.fn() }
    Object.defineProperty(view, 'renderer', { value: () => ({ frame: () => ({ nativeElement: frame }) }) })
    const previous = view.query().parameters
    fixture.componentRef.setInput('disabled', true)
    view.focusUpdate()
    expect(frame.focus).not.toHaveBeenCalled()
    expect(view.query().parameters.updateFocus).toBe(0)
    fixture.componentRef.setInput('disabled', false)
    view.focusUpdate()
    expect(frame.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(frame.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    expect(view.query().parameters).toEqual({ ...previous, updateFocus: 1 })
  })
  it('accepts only scoped actions and never accepts a navigation target from the frame', async () => {
    const { api, view, command, http } = await mount()
    const open = jest.fn()
    view.open.subscribe(open)
    await command({ event: 'open', assistantSlug: 'foreign' })
    await command({ event: 'open' }, 'other')
    expect(open).not.toHaveBeenCalled()
    await command({ event: 'open' })
    expect(open).toHaveBeenCalledTimes(1)
    const run = (action: string, input: Record<string, unknown>) =>
      firstValueFrom(api.executeAction('single', 'finance', key, action, { input }))
    await expect(run('initialize', target)).rejects.toThrow()
    await expect(run('update', { ...target, installationScope: 'personal' })).rejects.toThrow()
    await expect(run('update', { ...target, pluginName: 'other' })).rejects.toThrow()
    const read = run('update-progress', target)
    http.expectOne(base + 'action').flush({ success: true, data: null })
    expect(await read).toEqual({ success: true, data: null })
  })
})
