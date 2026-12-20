import './bosi-conversation-detail.test-setup'
import { TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import { of, Subject } from 'rxjs'
import { XpertWorkbenchInitialLayoutEnum, type XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { BosiConversationDetailComponent } from './bosi-conversation-detail.component'
import { BosiWorkbenchViewUrlState } from './bosi-workbench-view-url-state.service'
import {
  injectWorkbenchViewHost,
  WorkbenchViewNavigation
} from '../../../@core/services/workbench-view-navigation.service'
import {
  buildFixedViewManifest,
  configureConversationDetailTests,
  getRuntimeInput,
  settle
} from './bosi-conversation-detail.test-setup'
import { getBosiChatkitPetStorageKey, getBosiWorkbenchLayoutStorageKey } from './bosi-workbench-layout-storage.service'

const remoteView: XpertExtensionViewManifest['view'] = {
  type: 'remote_component',
  runtime: 'react',
  protocolVersion: 1,
  component: { isolation: 'iframe', entry: 'test-view' },
  dataSource: { mode: 'platform' }
}

describe('Configured Workbench entry', () => {
  const setup = configureConversationDetailTests([BosiWorkbenchViewUrlState])

  it.each(['/chat/bosi/c', '/chat/bosi/assistant', '/chat/x/bid/c', '/chat/x/assistant-1/c'])(
    'keeps the mounted Assistant and thread at %s for explicit menu requests',
    async (path) => {
      const { facade } = setup()
      const router = TestBed.inject(Router)
      router.resetConfig([{ path: '**', children: [] }])
      const thread = path + '/thread-1'
      await router.navigateByUrl(thread + '?view=old&viewSelection=stale&viewParameters=%7B%7D&mode=focus#details')
      const fixture = TestBed.createComponent(BosiConversationDetailComponent)
      await settle(fixture)
      const frame = fixture.nativeElement.querySelector('xpert-chatkit')
      const views = TestBed.inject(WorkbenchViewNavigation)
      const state = TestBed.inject(BosiWorkbenchViewUrlState)
      const view = { viewKey: 'platform.workspace-files__files' }
      const open = () => views.openMenu('assistant-1', view, ['/chat/bosi/c'], 'root')
      expect(await open()).toBe(true)
      expect(router.url).toBe(thread + '?view=' + view.viewKey + '&mode=focus&viewLayout=maximized#details')
      const initial = state.menuRequestId()
      expect(initial).toBeDefined()
      expect(await open()).toBe(true)
      expect(state.menuRequestId()).not.toEqual(initial)
      expect(fixture.nativeElement.querySelector('xpert-chatkit')).toBe(frame)
      expect(views.openHere('another', view)).toBeNull()
      expect(views.openHere('assistant-1', view, { projectId: 'other' })).toBeNull()
      facade.group.set({ id: 'group-1' })
      expect(views.openHere('assistant-1', view)).toBeNull()
      facade.group.set(null)
      fixture.destroy()
      expect(views.openHere('assistant-1', view)).toBeNull()
    }
  )

  it('maximizes the default on entry and restores a manual split or dismissal on remount', async () => {
    const { facade, viewExtensionApi } = setup()
    const viewKey = 'bid.view-provider__bid.studio'
    facade.defaultViewKey.set(viewKey)
    facade.initialLayout.set(XpertWorkbenchInitialLayoutEnum.WorkbenchMaximized)
    viewExtensionApi.getSlotViews.mockReturnValue(of([buildFixedViewManifest(viewKey, { view: remoteView })]))
    const router = TestBed.inject(Router)
    router.resetConfig([{ path: 'chat/x/:assistant/c', children: [] }])
    const entry = '/chat/x/bid/c'
    await router.navigateByUrl(entry)
    let fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)

    const workbench = () => getRuntimeInput().workbench!()!
    expect(workbench().navigation?.view).toEqual({ viewKey, layout: 'maximized' })
    expect(router.url).toBe(entry)

    const splitView = { viewKey, layout: 'split' } as const
    await workbench().onNavigationChange!({ projectId: null, view: splitView })
    expect(router.parseUrl(router.url).queryParams).toEqual({ view: viewKey, viewLayout: 'split' })
    fixture.destroy()
    fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    expect(workbench().navigation?.view).toEqual(splitView)

    await workbench().onNavigationChange!({ projectId: null, view: null })
    expect(router.parseUrl(router.url).queryParams).toEqual({ view: '' })
    fixture.destroy()
    fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    expect(workbench().navigation?.view).toBeNull()
  })
})

describe('ChatKit-only conversation shell', () => {
  const setup = configureConversationDetailTests()

  it('does not infer the Bosi root volume from a thread whose history is still loading', async () => {
    const { facade, workbenchViewUrlState } = setup()
    TestBed.runInInjectionContext(() => injectWorkbenchViewHost({ ...facade, projectId: undefined }, () => null))
    const views = TestBed.inject(WorkbenchViewNavigation)
    const view = { viewKey: 'platform.workspace-files__files' }
    expect(views.openHere('assistant-1', view, { projectId: null })).toBeNull()
    expect(workbenchViewUrlState.setViewState).not.toHaveBeenCalled()
    facade.threadId.set(null)
    expect(await views.openHere('assistant-1', view, { projectId: null })).toBe(true)
  })

  it.each(Object.values(XpertWorkbenchInitialLayoutEnum))(
    'fills the page despite the configured %s layout and saved maximized/pet preferences',
    async (layout) => {
      const { facade } = setup()
      facade.initialLayout.set(layout)
      localStorage.setItem(getBosiWorkbenchLayoutStorageKey('user-1', 'assistant-1'), 'maximized')
      localStorage.setItem(getBosiChatkitPetStorageKey('user-1', 'assistant-1'), 'true')
      const fixture = TestBed.createComponent(BosiConversationDetailComponent)
      await settle(fixture)
      const root: HTMLElement = fixture.nativeElement
      expect(root.querySelectorAll('xpert-chatkit')).toHaveLength(1)
      expect(root.querySelectorAll('section')).toHaveLength(1)
      expect(root.querySelector('[data-workbench-chat-shell]')?.classList).toContain('w-full')
      expect(root.querySelector('[data-workbench-chat-shell]')?.getAttribute('aria-hidden')).toBeNull()
      expect(
        root.querySelector('[data-chatkit-resize-handle], [data-show-workbench-panel], [data-chat-sidebar-backdrop]')
      ).toBeNull()
      expect(getRuntimeInput().displayMode).toBe('chat')
      expect(getRuntimeInput().pet).toBe(false)
      expect(getRuntimeInput().workbench?.()).toMatchObject({ enabled: true, sideChat: { enabled: true } })
    }
  )

  it('keeps one ChatKit element through loading, route and Project changes', async () => {
    const { facade } = setup()
    const fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    const frame = fixture.nativeElement.querySelector('xpert-chatkit')
    facade.loading.set(true)
    await settle(fixture)
    expect(frame.hasAttribute('inert')).toBe(true)
    expect(fixture.nativeElement.querySelector('xp-workbench-loading-indicator')).not.toBeNull()
    facade.projectId.set('project-b')
    facade.threadId.set('thread-b')
    facade.loading.set(false)
    await settle(fixture)
    expect(fixture.nativeElement.querySelector('xpert-chatkit')).toBe(frame)
    expect(frame.hasAttribute('inert')).toBe(false)
    expect(fixture.nativeElement.querySelector('xp-workbench-loading-indicator')).toBeNull()
  })

  it('restores supported View selection after refresh and history changes without an outer panel', async () => {
    const { facade, viewExtensionApi, workbenchViewUrlState: url } = setup()
    const embedded = buildFixedViewManifest('embedded', { view: remoteView })
    viewExtensionApi.getSlotViews.mockReturnValue(of([embedded, buildFixedViewManifest('legacy')]))
    facade.defaultViewKey.set(embedded.key)
    url.viewKey.set(embedded.key)
    url.viewLayout.set('maximized')
    url.viewQuery.set({ selectionId: 'record-a' })
    let fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    const frame = fixture.nativeElement.querySelector('xpert-chatkit')
    expect(getRuntimeInput().workbench?.().navigation?.view).toEqual({
      viewKey: 'embedded',
      selectionId: 'record-a',
      layout: 'maximized'
    })
    await expect(fixture.componentInstance.openWorkbenchView({ viewKey: 'legacy' })).rejects.toThrow('not available')
    url.viewQuery.set({ selectionId: 'record-b' })
    await settle(fixture)
    expect(getRuntimeInput().workbench?.().navigation?.view?.selectionId).toBe('record-b')
    expect(fixture.nativeElement.querySelector('xpert-chatkit')).toBe(frame)
    fixture.destroy()
    fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    expect(getRuntimeInput().workbench?.().navigation?.view?.selectionId).toBe('record-b')
    expect(fixture.nativeElement.querySelectorAll('section')).toHaveLength(1)
  })

  it('authorizes a legacy Project deep link before selecting its embedded destination', async () => {
    const { facade, viewExtensionApi, workbenchViewUrlState: url } = setup()
    viewExtensionApi.getSlotViews.mockReturnValue(of([buildFixedViewManifest('embedded', { view: remoteView })]))
    url.projectId.set('project-b')
    url.viewKey.set('embedded')
    url.viewQuery.set({ selectionId: 'record-b' })
    const fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    expect(viewExtensionApi.getSlotViews).toHaveBeenCalledWith('agent', 'assistant-1', 'agent.workbench', {
      runtimeScope: { projectId: 'project-b' }
    })
    expect(facade.onChatProjectChange).toHaveBeenCalledWith('project-b', {
      viewKey: 'embedded',
      selectionId: 'record-b'
    })
  })

  it('keeps the routed view on focus and while rechecking permissions, then closes it if access was revoked', async () => {
    const { projectPermissions, viewExtensionApi, workbenchViewUrlState: url } = setup()
    const read = { permission: 'read', enabled: true }
    const edit = { permission: 'edit', enabled: true }
    projectPermissions.userRolePermissions$.next([read, edit])
    const embedded = buildFixedViewManifest('embedded', { view: remoteView })
    url.viewKey.set(embedded.key)
    url.viewLayout.set('maximized')
    url.viewQuery.set({ selectionId: 'record-a' })
    viewExtensionApi.getSlotViews.mockReturnValue(of([embedded]))
    const fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    const active = () => getRuntimeInput().workbench?.().navigation?.view
    const selection = { viewKey: embedded.key, selectionId: 'record-a', layout: 'maximized' }
    expect(active()).toEqual(selection)

    // Focus hydration returns new objects, sometimes in a different order.
    projectPermissions.userRolePermissions$.next([{ ...edit }, { ...read }])
    await settle(fixture)
    expect(viewExtensionApi.getSlotViews).toHaveBeenCalledTimes(1)
    expect(active()).toEqual(selection)

    const pending = new Subject<XpertExtensionViewManifest[]>()
    viewExtensionApi.getSlotViews.mockReturnValue(pending)
    projectPermissions.userRolePermissions$.next([read, { ...edit, enabled: false }])
    await settle(fixture)
    expect(viewExtensionApi.getSlotViews).toHaveBeenCalledTimes(2)
    expect(active()).toEqual(selection)
    pending.next([{ ...embedded, visible: false }])
    await settle(fixture)
    expect(active()).toBeNull()
  })

  it('never restores a previous Project manifest after its delayed discovery completes', async () => {
    const { facade, viewExtensionApi } = setup()
    const oldViews = new Subject<XpertExtensionViewManifest[]>()
    facade.projectId.set('project-a')
    viewExtensionApi.getSlotViews.mockReturnValue(oldViews)
    const fixture = TestBed.createComponent(BosiConversationDetailComponent)
    await settle(fixture)
    viewExtensionApi.getSlotViews.mockReturnValue(of([buildFixedViewManifest('current', { view: remoteView })]))
    facade.projectId.set('project-b')
    await settle(fixture)
    oldViews.next([buildFixedViewManifest('stale', { view: remoteView })])
    await settle(fixture)
    expect(fixture.componentInstance.availableWorkbenchViews().map((view) => view.viewKey)).toEqual(['current'])
  })
})
