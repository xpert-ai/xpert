import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { AGENT_WORKBENCH_SLOT, type XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { BehaviorSubject, of, Subject, throwError } from 'rxjs'
import { Store, ViewExtensionApiService } from '../../@core'
import { XpertPublicationService } from '../../@core/services/xpert-publication.service'
import { BosiWorkbenchViewUrlState } from '../chat/bosi/bosi-workbench-view-url-state.service'
import { BosiActiveThread } from '../chat/bosi/bosi-conversation-scope'
import { injectChatkitWorkbenchViews } from '../chat/bosi/conversation-detail/chatkit/views'
import {
  ASSISTANT_LIBRARY_VIEW as files,
  ASSISTANT_SETTINGS_VIEW as settings,
  SPACES_VIEW as spaces,
  assistantMenuItems
} from './cloud-sidebar-assistant-content'
import { injectWorkbenchMenu, openAssistantView, workbenchTarget } from './cloud-sidebar-workbench'

jest.mock('../../@core', () => ({ Store: class Store {}, ViewExtensionApiService: class ViewExtensionApiService {} }))

const assistant = { id: 'assistant', slug: 'helper' }
const route = '/chat/x/helper/p/project/c/thread'
function view(key: string, overrides: Partial<XpertExtensionViewManifest> = {}): XpertExtensionViewManifest {
  return {
    key,
    title: { en_US: key },
    hostType: 'agent',
    slot: AGENT_WORKBENCH_SLOT,
    source: { provider: 'test' },
    view: {
      type: 'remote_component',
      runtime: 'react',
      protocolVersion: 1,
      component: { isolation: 'iframe', entry: 'test' },
      dataSource: { mode: 'platform' }
    },
    dataSource: { mode: 'platform' },
    ...overrides
  }
}
const root = [view(files), view(settings), view('root-only')]
const keys = (items: { viewKey: string }[]) => items.map((item) => item.viewKey)

describe('Assistant Workbench resources', () => {
  it('never opens a project-only space outside a project or offers duplicate resources', () => {
    expect(keys(assistantMenuItems([view(spaces), view(files), view(files)], null, 'en'))).toEqual([files])
    expect(assistantMenuItems([view(spaces)], null, 'en')).toEqual([])
    expect(keys(assistantMenuItems(root, [view(files), view(spaces), view(settings)], 'en'))).toEqual([
      spaces,
      settings
    ])
    expect(keys(assistantMenuItems([], [view(spaces)], 'en'))).toEqual([spaces])
  })
  it('uses only the current project files and extensions, inheriting only permitted settings from root', () => {
    const custom = view('orders', { workbench: { menu: { order: 0, label: { en_US: 'Orders', zh_Hans: '订单' } } } })
    const items = assistantMenuItems(root, [custom, view(files)], 'zh-Hans')
    expect(keys(items)).toEqual(['orders', files, settings])
    expect(items[0].title).toBe('订单')
    expect(keys(assistantMenuItems(root, [], 'en'))).toEqual([settings])
    expect(assistantMenuItems([], [view(settings)], 'en')).toEqual([])
  })
  it.each([
    view(spaces, { visible: false }),
    view(spaces, { workbench: { menu: { enabled: false } } }),
    view(spaces, { view: { type: 'raw_json' } })
  ])('uses same-scope Files when Spaces cannot be offered (#%#)', (unavailable) => {
    expect(keys(assistantMenuItems([], [view(files), unavailable], 'en'))).toEqual([files])
    expect(assistantMenuItems([], [unavailable], 'en')).toEqual([])
  })
  it('rejects unrelated route, thread and assistant scopes', () => {
    const thread = { assistantId: 'assistant', threadId: 'thread', projectId: 'project' }
    expect(workbenchTarget(route, assistant, false, null)?.projectId).toBe('project')
    expect(workbenchTarget(route, { id: 'other' }, false, null)?.projectId).toBeNull()
    expect(workbenchTarget(route, assistant, true, thread)?.projectId).toBeNull()
    expect(workbenchTarget('/chat/bosi/c?viewProject=old', assistant, true, thread)?.projectId).toBeNull()
    expect(workbenchTarget('/chat/bosi/c/unknown', assistant, true, thread)?.pending).toBe(true)
    expect(workbenchTarget('/chat/bosi/c/thread', { id: 'other' }, true, thread)?.pending).toBe(true)
    expect(workbenchTarget('/chat/bosi/assistant/thread', assistant, true, thread)?.projectId).toBe('project')
  })
})

describe('live Workbench menus', () => {
  const getSlotViews = jest.fn()
  const permissions = signal(0)
  const roles = new BehaviorSubject<string[]>([])
  const url = signal(route)
  const menu = (bosi = false) =>
    TestBed.runInInjectionContext(() => injectWorkbenchMenu({ assistant: () => assistant, bosi, url, permissions }))
  beforeEach(() => {
    getSlotViews.mockReset()
    url.set(route)
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: Store, useValue: { organizationId: 'org', userRolePermissions$: roles } },
        { provide: ViewExtensionApiService, useValue: { getSlotViews } }
      ]
    })
  })
  afterEach(() => TestBed.resetTestingModule())

  it('waits for the Bosi project and offers retry without opening root Files on failure', () => {
    url.set('/chat/bosi/c/thread')
    const active = TestBed.inject(BosiActiveThread)
    const current = menu(true)
    TestBed.flushEffects()
    expect(getSlotViews).not.toHaveBeenCalled()
    expect(current.state().loading).toBe(true)
    getSlotViews.mockReturnValueOnce(of(root)).mockReturnValueOnce(throwError(() => new Error('offline')))
    active.current.set({ assistantId: 'assistant', threadId: 'thread', projectId: 'project' })
    TestBed.flushEffects()
    expect(getSlotViews).toHaveBeenLastCalledWith('agent', 'assistant', AGENT_WORKBENCH_SLOT, {
      runtimeScope: { projectId: 'project' }
    })
    expect(current.state().error).toBe(true)
    expect(keys(current.state().items)).toEqual([settings])
    getSlotViews.mockReturnValueOnce(of(root)).mockReturnValueOnce(of([view(files), view(spaces)]))
    current.retry()
    TestBed.flushEffects()
    expect(keys(current.state().items)).toEqual([spaces, settings])
    expect(current.state().error).toBe(false)
  })
  it('invalidates stale project responses and immediately withdraws actions on permission change', () => {
    const old = new Subject<XpertExtensionViewManifest[]>()
    getSlotViews.mockReturnValueOnce(of(root)).mockReturnValueOnce(old)
    const current = menu()
    TestBed.flushEffects()
    url.set('/chat/x/helper/p/next/c')
    getSlotViews.mockReturnValueOnce(of([])).mockReturnValueOnce(of([view(files)]))
    TestBed.flushEffects()
    old.next([view(spaces)])
    old.complete()
    expect(keys(current.state().items)).toEqual([files])
    getSlotViews.mockReturnValue(of([]))
    permissions.update((p) => p + 1)
    expect(current.state().items).toEqual([])
    TestBed.flushEffects()
    expect(current.state()).toEqual({ loading: false, error: false, items: [] })
  })
  it('refreshes the menu and ChatKit host together after publishing this assistant only', () => {
    url.set('/chat/x/helper/c')
    getSlotViews.mockReturnValue(of([view(files)]))
    const current = menu()
    const host = TestBed.runInInjectionContext(() =>
      injectChatkitWorkbenchViews({ hostId: () => assistant.id, scope: () => ({}) })
    )
    const publications = TestBed.inject(XpertPublicationService).changes$
    TestBed.flushEffects()
    publications.next({ assistantId: 'other', organizationId: 'org' })
    publications.next({ assistantId: 'assistant', organizationId: 'other' })
    TestBed.flushEffects()
    expect(getSlotViews).toHaveBeenCalledTimes(2)
    expect(keys(host())).toEqual([files])
    getSlotViews.mockReturnValue(of([view(settings)]))
    publications.next({ assistantId: 'assistant', organizationId: 'org' })
    TestBed.flushEffects()
    expect(keys(current.state().items)).toEqual([settings])
    expect(keys(host())).toEqual([settings])
    getSlotViews.mockReturnValue(of([]))
    roles.next([])
    TestBed.flushEffects()
    expect(host()).toEqual([])
  })
  it.each([true, false])(
    'opens project settings at the assistant root and preserves the original URL for history (Bosi %s)',
    async (bosi) => {
      const router = TestBed.inject(Router)
      const path = bosi ? '/chat/bosi/c/thread' : route
      await router.navigateByUrl(path + '?viewProject=other&viewSelection=old&viewParameters=stale')
      await openAssistantView(router, assistant, bosi, spaces, 'project')
      expect(router.url).toBe(path + '?view=' + spaces + '&viewLayout=maximized')
      await openAssistantView(router, assistant, bosi, settings, 'project')
      expect(router.url).toBe(
        (bosi ? '/chat/bosi/c' : '/chat/x/helper/c') + '?view=' + settings + '&viewLayout=maximized'
      )
      const state = TestBed.inject(BosiWorkbenchViewUrlState)
      await state.setViewState(null, null, { closed: true })
      expect(router.url).toBe(path + '?view=' + spaces + '&viewLayout=maximized')
    }
  )
  it('never forwards a foreign assistant thread, project or selected record', async () => {
    const router = TestBed.inject(Router)
    await router.navigateByUrl(route + '?viewSelection=old&viewProject=foreign&other=value')
    await openAssistantView(router, { id: 'second' }, false, files, null)
    expect(router.url).toBe('/chat/x/second/c?view=' + files + '&viewLayout=maximized')
  })
})
