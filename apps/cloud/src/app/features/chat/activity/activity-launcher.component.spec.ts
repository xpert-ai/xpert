import { PluginApplicationService } from '../../../@core/services/plugin-application.service'
import { AssistantBindingService } from '../../../@core/services/assistant-binding.service'
import { Component, input, signal } from '@angular/core'
import { TestBed, fakeAsync, tick, DeferBlockState } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideRouter, Router } from '@angular/router'
import { WORKBENCH_VIEW_MENU_CLICK } from '../bosi/bosi-workbench-view-url-state.service'
import { WorkbenchViewNavigation } from '../../../@core/services/workbench-view-navigation.service'
import { TranslateModule } from '@ngx-translate/core'
import { of } from 'rxjs'
import { AGENT_WORKBENCH_SLOT, WORKBENCH_NAVIGATION_OPEN_COMMAND } from '@xpert-ai/contracts'
import {
  ACTIVITY_VIEW_KEY,
  ANALYTICS_VIEW_KEY,
  ActivityCenterService
} from '../../../@core/services/activity-center.service'
import { ViewExtensionApiService } from '../../../@core/services/view-extension-api.service'
import { ViewClientCommandRegistry } from '../../../@shared/view-extension/view-client-command-registry.service'
import { ExtensionHostOutletComponent } from '../../../@shared/view-extension/extension-host-outlet.component'
import { ActivityLauncherComponent } from './activity-launcher.component'

jest.mock('../../../@core/services/plugin-application.service', () => ({
  PluginApplicationService: class PluginApplicationService {}
}))
jest.mock('../../../@core/services/assistant-binding.service', () => ({
  AssistantBindingService: class AssistantBindingService {}
}))
jest.mock('../../../@core/services/view-extension-api.service', () => ({
  ViewExtensionApiService: class ViewExtensionApiService {}
}))
jest.mock('../../../@shared/view-extension/extension-host-outlet.component', () => {
  const { Component } = jest.requireActual('@angular/core')
  @Component({ standalone: true, selector: 'xp-extension-host-outlet', template: '' })
  class ExtensionHostOutletComponent {}
  return { ExtensionHostOutletComponent }
})
@Component({ standalone: true, selector: 'xp-extension-host-outlet', template: '' })
class Outlet {
  readonly mode = input('')
  readonly hostType = input('')
  readonly hostId = input('')
  readonly slot = input('')
  readonly viewKey = input('')
  readonly query = input({})
  readonly fillAvailableHeight = input(false)
}
const badge = { global: true, bosi: 'bosi', active: 4, attention: 1, counts: { developer: 2 }, incomplete: [] }

describe('activity drawer host', () => {
  it('opens the agent slot without leaving the conversation and delegates only this view to the Bosi tab', async () => {
    const client = {
      badges: signal(null),
      watch: jest.fn(() => of(badge)),
      open: jest.fn().mockResolvedValue(true),
      readPersonal: jest.fn().mockResolvedValue({ success: true })
    }
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ActivityLauncherComponent],
      providers: [provideRouter([]), { provide: ActivityCenterService, useValue: client }]
    }).overrideComponent(ActivityLauncherComponent, {
      remove: { imports: [ExtensionHostOutletComponent] },
      add: { imports: [Outlet] }
    })
    const f = TestBed.createComponent(ActivityLauncherComponent)
    f.componentRef.setInput('bosi', 'bosi')
    f.detectChanges()
    f.detectChanges()
    const dialog = f.nativeElement.querySelector('dialog')
    dialog.showModal = jest.fn()
    dialog.close = jest.fn()
    const original = TestBed.inject(Router).url
    f.nativeElement.querySelectorAll('button')[1].click()
    f.detectChanges()
    const [defer] = await f.getDeferBlocks()
    if (defer) await defer.render(DeferBlockState.Complete)
    f.detectChanges()
    const outlet: Outlet = f.debugElement.query(By.directive(Outlet)).componentInstance
    expect([outlet.mode(), outlet.hostType(), outlet.hostId(), outlet.slot(), outlet.viewKey()]).toEqual([
      'single-view',
      'agent',
      'bosi',
      AGENT_WORKBENCH_SLOT,
      ACTIVITY_VIEW_KEY
    ])
    expect(outlet.query()).toEqual({ parameters: { compact: true, filter: 'attention' } })
    expect(TestBed.inject(Router).url).toBe(original)
    const registry = f.debugElement.injector.get(ViewClientCommandRegistry)
    const commandContext = {
      hostId: 'bosi',
      hostType: 'agent',
      viewKey: ACTIVITY_VIEW_KEY,
      manifest: {
        key: ACTIVITY_VIEW_KEY,
        hostType: 'agent',
        slot: AGENT_WORKBENCH_SLOT,
        title: { en_US: 'Activity' },
        source: { provider: 'platform.activity-center' },
        view: {
          type: 'remote_component' as const,
          runtime: 'react' as const,
          protocolVersion: 1 as const,
          component: { entry: 'activity-center', isolation: 'iframe' as const },
          dataSource: { mode: 'platform' as const }
        },
        dataSource: { mode: 'platform' as const }
      }
    }
    const open = {
      target: 'workbench.view',
      viewKey: ACTIVITY_VIEW_KEY,
      selectionId: 'invocation/one',
      parameters: { scope: 'mine', filter: 'attention', q: 'demo' }
    }
    const read = { parameters: { mode: 'current', scope: 'mine', filter: 'attention', role: 'all' } }
    const foreign = { ...commandContext.manifest, source: { provider: 'plugin.foreign' } }
    await registry.execute('activity_center_read', read, { ...commandContext, manifest: foreign })
    expect(client.readPersonal).not.toHaveBeenCalled()
    await registry.execute('activity_center_read', read, commandContext)
    expect(client.readPersonal).toHaveBeenCalledWith('bosi', {}, read)
    await registry.execute(WORKBENCH_NAVIGATION_OPEN_COMMAND, { ...open, viewKey: 'foreign' }, commandContext)
    expect(client.open).not.toHaveBeenCalled()
    await registry.execute(WORKBENCH_NAVIGATION_OPEN_COMMAND, open, commandContext)
    expect(client.open).toHaveBeenCalledWith(open.selectionId, open.parameters)
    expect(dialog.close).toHaveBeenCalled()
    await registry.execute('activity_center_read', read, commandContext)
    expect(client.readPersonal).toHaveBeenCalledTimes(1)
    f.destroy()
    expect(client.badges()).toBeNull()
  })
  it('does a single badge read via the view channel and ignores the previous host', fakeAsync(() => {
    const api = {
      getSlotViews: jest.fn(() => of([{ key: ACTIVITY_VIEW_KEY }])),
      getViewData: jest.fn(() => of({ item: badge }))
    }
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ViewExtensionApiService, useValue: api }]
    })
    const service = TestBed.inject(ActivityCenterService)
    const notify = jest.fn()
    const s = service.watch('other').subscribe(notify)
    tick(0)
    expect(api.getViewData).toHaveBeenCalledWith('agent', 'other', ACTIVITY_VIEW_KEY, {
      parameters: { mode: 'badges' }
    })
    expect(notify).toHaveBeenCalledWith(null)
    s.unsubscribe()
    tick(60000)
    expect(api.getViewData).toHaveBeenCalledTimes(1)
  }))
  it('uses current list counts, ignores unchanged badges and preserves freshness across tab switches', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
    const api = {
      getSlotViews: jest.fn(() => of([{ key: ACTIVITY_VIEW_KEY }])),
      getViewData: jest.fn(() => of({ item: { ...badge, counts: { ...badge.counts } } }))
    }
    TestBed.configureTestingModule({ providers: [{ provide: ViewExtensionApiService, useValue: api }] })
    const service = TestBed.inject(ActivityCenterService)
    const emit = jest.fn()
    const sub = service.watch('bosi').subscribe((value) => {
      service.badges.set(value)
      emit(value)
    })
    const hidden = jest.spyOn(document, 'hidden', 'get')
    const hide = (value: boolean) => {
      hidden.mockReturnValue(value)
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      jest.advanceTimersByTime(0)
      expect(emit).toHaveBeenCalledTimes(1)
      jest.advanceTimersByTime(15000)
      hide(true)
      hide(false)
      jest.advanceTimersByTime(0)
      expect(api.getViewData).toHaveBeenCalledTimes(1)
      const result = await service.readPersonal(
        'bosi',
        {},
        { parameters: { mode: 'current', scope: 'mine', role: 'all', filter: 'attention' } }
      )
      expect(result.success).toBe(true)
      jest.advanceTimersByTime(31000)
      expect(api.getViewData).toHaveBeenCalledTimes(2)
      jest.advanceTimersByTime(4000)
      expect(api.getViewData).toHaveBeenCalledTimes(3)
      expect(emit).toHaveBeenCalledTimes(1)
      hide(true)
      jest.advanceTimersByTime(60000)
      expect(api.getViewData).toHaveBeenCalledTimes(3)
      hide(false)
      jest.advanceTimersByTime(0)
      expect(api.getViewData).toHaveBeenCalledTimes(4)
    } finally {
      sub.unsubscribe()
      hidden.mockRestore()
      jest.useRealTimers()
    }
  })
  it('adds only the visible group portraits to an authorized Bosi page and releases them with the catalog', async () => {
    const item = {
      ...badge,
      host: { id: 'bosi' },
      items: [{ assistant: { id: 'owner' }, executor: { id: 'peer' } }, { executor: { id: 'worker' } }, {}]
    }
    const api = { getViewData: jest.fn(() => of({ item })) }
    TestBed.configureTestingModule({ providers: [{ provide: ViewExtensionApiService, useValue: api }] })
    const service = TestBed.inject(ActivityCenterService)
    service.badges.set({ ...badge, global: true })
    const release = service.bindPortraits('bosi', [
      { id: 'owner', avatar: { url: '/avatar.png' } },
      { id: 'peer', avatar: { url: '/peer.png' } },
      { id: 'worker', avatar: { emoji: { id: 'cat', unified: '1F431' } } },
      { id: 'hidden', avatar: { url: '/hidden.png' } }
    ])
    const query = { parameters: { mode: 'current', scope: 'mine', role: 'all', filter: 'all' } }
    const result = await service.readPersonal('bosi', {}, query)
    expect(result.data?.item).toEqual({
      ...item,
      avatars: { owner: { url: '/avatar.png' }, worker: { emoji: { id: 'cat', unified: '1F431' } } }
    })
    release()
    expect((await service.readPersonal('bosi', {}, query)).data?.item).toEqual(item)
  })
  it('only reads the signed-in Bosi personal View and discards replies after a host switch', async () => {
    const api = { getViewData: jest.fn(() => of({ item: badge })) }
    TestBed.configureTestingModule({ providers: [{ provide: ViewExtensionApiService, useValue: api }] })
    const service = TestBed.inject(ActivityCenterService)
    service.badges.set({ ...badge, global: true })
    const query = {
      page: 1,
      search: 'demo',
      parameters: { mode: 'history', scope: 'mine', filter: 'all', role: 'all' }
    }
    const scope = { conversationId: 'original' }
    expect(await service.readPersonal('other', scope, query)).toMatchObject({ success: false })
    for (const bad of [
      { ...query, hostId: 'other' },
      { parameters: { operation: 'controls' } },
      { ...query, parameters: { ...query.parameters, scope: 'organization' } }
    ])
      expect(await service.readPersonal('bosi', scope, bad)).toMatchObject({ success: false })
    expect(api.getViewData).not.toHaveBeenCalled()
    expect(await service.readPersonal('bosi', scope, query)).toMatchObject({ success: true })
    expect(api.getViewData).toHaveBeenCalledWith('agent', 'bosi', ACTIVITY_VIEW_KEY, query, scope)
    const pending = service.readPersonal('bosi', scope, query)
    service.badges.set(null)
    expect(await pending).toMatchObject({ success: false, code: 'stale_context' })
  })
  it('offers the App detail only to administrators who can initialize it, with no automatic setup', async () => {
    const api = { getViewData: jest.fn().mockReturnValue(of({ item: { setup: true } })) }
    const apps = {
      getDetail: jest.fn().mockReturnValue(of({ status: { status: 'not_installed', initializationAccess: 'allowed' } }))
    }
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ViewExtensionApiService, useValue: api },
        { provide: PluginApplicationService, useValue: apps }
      ]
    })
    const service = TestBed.inject(ActivityCenterService)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    const link = (action: string) => service.link('activity', 'bosi', {}, { action }, () => true)
    expect(await link('available')).toEqual({ success: true, data: 'setup' })
    expect(await link('open')).toMatchObject({ success: false })
    apps.getDetail.mockReturnValueOnce(
      of({ status: { status: 'not_installed', initializationAccess: 'role_required' } })
    )
    expect(await link('setup')).toMatchObject({ success: false })
    expect(navigate).not.toHaveBeenCalled()
    expect(await link('setup')).toEqual({ success: true })
    expect(navigate).toHaveBeenCalledWith(['/explore/apps', 'execution-observability'], {
      queryParams: { plugin: '@xpert-ai/plugin-execution-observability' }
    })
  })
  it.each(['bound', 'bound-slug'])(
    'uses Workbench navigation both ways when the resolved host is %s',
    async (target) => {
      const executionId = '00000000-0000-4000-8000-000000000011'
      const api = {
        getViewData: jest.fn().mockReturnValue(of({ item: { host: target, viewKey: ANALYTICS_VIEW_KEY } }))
      }
      TestBed.configureTestingModule({
        providers: [provideRouter([]), { provide: ViewExtensionApiService, useValue: api }]
      })
      const service = TestBed.inject(ActivityCenterService)
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigate')
      const local = { slug: 'bound-slug', hasCenter: true, openView: jest.fn().mockResolvedValue(true) }
      const scope = { projectId: 'project', conversationId: 'conversation' }
      const link = (from: 'activity' | 'analytics', id?: string) =>
        service.link(from, 'bound', scope, { action: 'open', executionId: id }, () => true, local)
      expect(await link('activity')).toEqual({ success: true })
      expect(local.openView).toHaveBeenLastCalledWith({ viewKey: ANALYTICS_VIEW_KEY })
      expect(await link('analytics')).toEqual({ success: true })
      expect(local.openView).toHaveBeenLastCalledWith({ viewKey: ACTIVITY_VIEW_KEY })
      expect(await link('activity', executionId)).toEqual({ success: true })
      expect(local.openView).toHaveBeenLastCalledWith({
        viewKey: ANALYTICS_VIEW_KEY,
        selectionId: executionId,
        parameters: { following: false }
      })
      const item = { global: false, host: { id: 'bound' }, items: [{ observation: { id: executionId }, children: [] }] }
      api.getViewData.mockReturnValueOnce(of({ item: { ...item, items: [] } })).mockReturnValueOnce(of({ item }))
      expect(await link('analytics', executionId)).toEqual({ success: true })
      expect(api.getViewData).toHaveBeenLastCalledWith(
        'agent',
        'bound',
        ACTIVITY_VIEW_KEY,
        { selectionId: 'execution/' + executionId, parameters: { mode: 'current', scope: 'mine' } },
        scope
      )
      expect(local.openView).toHaveBeenLastCalledWith({
        viewKey: ACTIVITY_VIEW_KEY,
        selectionId: 'execution/' + executionId,
        parameters: { history: false, scope: 'mine', filter: 'all', role: 'all', q: '' }
      })
      local.openView.mockResolvedValueOnce(false)
      expect(await link('activity')).toMatchObject({ success: false })
      expect(navigate).not.toHaveBeenCalled()
    }
  )
  it('does not open a local execution after a scope change or a mismatched owner', async () => {
    const executionId = '00000000-0000-4000-8000-000000000011'
    const item = { global: false, host: { id: 'other' }, items: [{ observation: { id: executionId }, children: [] }] }
    const api = { getViewData: jest.fn().mockReturnValue(of({ item })) }
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ViewExtensionApiService, useValue: api }]
    })
    const service = TestBed.inject(ActivityCenterService)
    service.badges.set({ ...badge, global: true })
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate')
    const local = { hasCenter: true, openView: jest.fn() }
    let current = true
    const link = () => service.link('analytics', 'bosi', {}, { action: 'open', executionId }, () => current, local)
    expect(await link()).toMatchObject({ success: false })
    api.getViewData.mockReturnValueOnce(of({ item: { ...item, host: { id: 'bosi' } } }))
    const pending = link()
    current = false
    expect(await pending).toMatchObject({ success: false })
    expect(local.openView).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })
  it('resolves analytics on the server and never forwards source context to the new Assistant', async () => {
    const executionId = '00000000-0000-4000-8000-000000000011'
    const target = { host: 'admin-assistant', viewKey: ANALYTICS_VIEW_KEY }
    const api = { getViewData: jest.fn().mockReturnValue(of({ item: target })) }
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ViewExtensionApiService, useValue: api }]
    })
    const service = TestBed.inject(ActivityCenterService)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    const link = (payload: object, current = true) =>
      service.link('activity', 'source', { conversationId: 'private' }, payload, () => current, {
        slug: 'source-slug',
        hasCenter: true,
        openView: jest.fn().mockRejectedValue(new Error('Wrong Assistant'))
      })
    expect(await link({ action: 'open', host: 'foreign' })).toMatchObject({ success: false })
    expect(await link({ action: 'open', executionId: 'bad' })).toMatchObject({ success: false })
    expect(api.getViewData).not.toHaveBeenCalled()
    expect(await link({ action: 'available' })).toEqual({ success: true })
    expect(await link({ action: 'open' }, false)).toMatchObject({ success: false })
    api.getViewData.mockReturnValueOnce(of({ item: { ...target, viewKey: 'another' } }))
    expect(await link({ action: 'open' })).toMatchObject({ success: false })
    expect(navigate).not.toHaveBeenCalled()
    expect(await link({ action: 'open', executionId })).toEqual({ success: true })
    expect(navigate).toHaveBeenCalledWith(
      ['/chat/x', 'admin-assistant', 'c'],
      expect.objectContaining({
        queryParams: {
          view: ANALYTICS_VIEW_KEY,
          viewLayout: 'maximized',
          viewSelection: executionId,
          viewParameters: '{"following":false}'
        }
      })
    )
    expect(JSON.stringify(navigate.mock.calls)).not.toContain('private')
  })
  it('returns to the exact personal execution without disclosing the Bosi snapshot to the analysis plugin', async () => {
    const executionId = '00000000-0000-4000-8000-000000000011'
    const reply = (id: string) =>
      of({ item: { ...badge, items: [{ title: 'private', children: [{ observation: { id } }] }] } })
    const api = { getViewData: jest.fn().mockReturnValue(reply('00000000-0000-4000-8000-000000000012')) }
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ViewExtensionApiService, useValue: api }]
    })
    const service = TestBed.inject(ActivityCenterService)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    const link = () => service.link('analytics', 'admin', {}, { action: 'open', executionId }, () => true)
    expect(await link()).toMatchObject({ success: false })
    service.badges.set({ ...badge, global: true })
    expect(await link()).toMatchObject({ success: false })
    expect(navigate).not.toHaveBeenCalled()
    api.getViewData.mockReturnValueOnce(reply(executionId))
    expect(await link()).toEqual({ success: true })
    expect(navigate).toHaveBeenCalledWith(
      ['/chat/bosi/c'],
      expect.objectContaining({
        queryParams: expect.objectContaining({
          view: ACTIVITY_VIEW_KEY,
          viewSelection: 'execution/' + executionId,
          viewParameters: expect.stringContaining('"history":true')
        })
      })
    )
    api.getViewData.mockReturnValueOnce(of({ item: { ...badge, items: [] } })).mockReturnValueOnce(reply(executionId))
    expect(await link()).toEqual({ success: true })
    expect(navigate).toHaveBeenLastCalledWith(
      ['/chat/bosi/c'],
      expect.objectContaining({
        queryParams: expect.objectContaining({ viewParameters: expect.stringContaining('"history":false') })
      })
    )
    const pending = link()
    service.badges.set(null)
    expect(await pending).toMatchObject({ success: false })
    expect(navigate).toHaveBeenCalledTimes(2)
  })
  it('resolves the authorized Bosi View when the sidebar has not finished loading', async () => {
    const binding = { get: jest.fn().mockReturnValue(of({ assistantId: 'bound', enabled: true })) }
    const api = {
      getSlotViews: jest
        .fn()
        .mockReturnValue(of([{ key: ACTIVITY_VIEW_KEY, source: { provider: 'platform.activity-center' } }]))
    }
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AssistantBindingService, useValue: binding },
        { provide: ViewExtensionApiService, useValue: api }
      ]
    })
    const service = TestBed.inject(ActivityCenterService)
    const available = () => service.link('analytics', 'admin', {}, { action: 'available' }, () => true)
    expect(await available()).toEqual({ success: true })
    expect(api.getSlotViews).toHaveBeenCalledWith('agent', 'bound', AGENT_WORKBENCH_SLOT)
    binding.get.mockReturnValue(of({ assistantId: 'bound', enabled: false }))
    expect(await available()).toMatchObject({ success: false })
  })
  it('skips unregistered Views on older hosts', fakeAsync(() => {
    const api = { getSlotViews: jest.fn(() => of([])), getViewData: jest.fn() }
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ViewExtensionApiService, useValue: api }]
    })
    const sub = TestBed.inject(ActivityCenterService).watch('older').subscribe()
    tick(0)
    expect(api.getViewData).not.toHaveBeenCalled()
    sub.unsubscribe()
  }))
  it('opens the drawer selection on the current Bosi pane without navigating to a second host', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] })
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate')
    const service = TestBed.inject(ActivityCenterService)
    service.badges.set({ ...badge, global: true })
    const inactive = jest.fn()
    const setViewState = jest.fn().mockResolvedValue(true)
    const views = TestBed.inject(WorkbenchViewNavigation)
    const host = { assistantId: () => 'bosi', projectId: () => null }
    views.register({ ...host, active: () => false, url: { setViewState: inactive } })
    views.register({ ...host, active: () => true, url: { setViewState } })
    const parameters = { scope: 'mine', filter: 'attention', q: '' }
    expect(await service.open('thread/one', parameters)).toBe(true)
    expect(setViewState).toHaveBeenCalledWith(
      ACTIVITY_VIEW_KEY,
      { selectionId: 'thread/one', parameters },
      { layout: 'maximized', menu: true }
    )
    expect(inactive).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })
  it('targets the existing workbench address with no independent activity route', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] })
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    await TestBed.inject(ActivityCenterService).open('thread/one')
    expect(navigate).toHaveBeenCalledWith(
      ['/chat/bosi/c'],
      expect.objectContaining({
        info: WORKBENCH_VIEW_MENU_CLICK,
        queryParams: expect.objectContaining({
          view: ACTIVITY_VIEW_KEY,
          viewSelection: 'thread/one',
          viewLayout: 'maximized'
        })
      })
    )
  })
})
