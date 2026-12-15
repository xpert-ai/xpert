import { Dialog } from '@angular/cdk/dialog'
import { provideHttpClient } from '@angular/common/http'
import { Component, signal } from '@angular/core'
import { DeferBlockBehavior, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideRouter, Router } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, of, Subject } from 'rxjs'
import {
  ChatConversationService,
  Store,
  ToastrService,
  ViewExtensionApiService,
  XpertProjectService
} from '@cloud/app/@core'
import { PROJECT_CONFIGURATION_VIEW } from '@xpert-ai/contracts'
import { ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension/view-client-command-registry.service'
import { XpertProjectApiService } from './project-api.service'
import { XpertProjectContentComponent } from './project-content.component'
import { XpertProjectShellComponent } from './project-shell.component'
import { XpertProjectFacade } from './project.facade'
import { routes } from './routes'
import { ProjectAccessContext } from './project-access'
import { matchProjectVisitor } from './project-access.guard'
import { PublicProjectSessionService } from '@cloud/app/@core/services/public-project-session.service'

@Component({ standalone: true, template: '<p>Overview</p>' })
class OverviewStub {}

describe('Project iframe tabs', () => {
  const keys = new Map([
    ['task.management', 'platform.project-tasks__timeline'],
    ['project.content', 'library'],
    ['project.files', 'platform.workspace-files__files'],
    ['project.configuration', PROJECT_CONFIGURATION_VIEW]
  ])
  const user$ = new BehaviorSubject<{ id: string } | null>(null)
  const selectedOrganization$ = new BehaviorSubject({ id: 'org' })
  const project = signal({ id: 'one', name: 'Project' })
  const projectLoading = signal(false)
  const publicViews = signal<Array<{ slot: string; viewKey?: string; readActions?: string[] }>>([])
  const slotManifest = (slot: string) => ({
    key: keys.get(slot),
    slot,
    title: { en_US: slot },
    hostType: 'project',
    source: { provider: 'example' },
    dataSource: { mode: 'platform', querySchema: { supportsParameters: true } },
    view: { type: 'remote_component', component: { isolation: 'iframe', entry: slot } }
  })
  const api = {
    getSlotViews: jest.fn((_host, _project, slot: string) => of([slotManifest(slot)])),
    getRemoteComponentEntry: jest.fn(() => of('<html><body><div id="root"></div></body></html>'))
  }
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  let harness: RouterTestingHarness
  const frames = () => Array.from(harness.routeNativeElement!.querySelectorAll('iframe'))
  function ready(frame: HTMLIFrameElement) {
    const send = jest.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { channel: 'xpertai.remote_component', protocolVersion: 1, type: 'ready' }
      })
    )
    return send
  }
  async function settle() {
    // The deferred pane, slot manifest and entry document settle in separate render passes.
    harness.detectChanges()
    await harness.fixture.whenStable()
    harness.detectChanges()
    await harness.fixture.whenStable()
    harness.detectChanges()
  }
  async function visit(path: string) {
    const shell = await harness.navigateByUrl('/project/' + path, XpertProjectShellComponent)
    await settle()
    return shell
  }
  beforeEach(async () => {
    jest.clearAllMocks()
    user$.next({ id: 'first' })
    selectedOrganization$.next({ id: 'org' })
    projectLoading.set(false)
    publicViews.set([
      { slot: 'task.management' },
      { slot: 'project.files' },
      { slot: 'project.configuration' },
      { slot: 'project.content', viewKey: 'library', readActions: [] }
    ])
    let serial = 0
    URL.createObjectURL = jest.fn(() => 'blob:project-' + ++serial)
    URL.revokeObjectURL = jest.fn()
    const children = routes.find((route) => route.path === ':id')!.children!
    const shell = {
      path: 'project/:id',
      component: XpertProjectShellComponent,
      children: children.map((route) => (route.component ? { ...route, component: OverviewStub } : route))
    }
    TestBed.configureTestingModule({
      deferBlockBehavior: DeferBlockBehavior.Playthrough,
      imports: [TranslateModule.forRoot()],
      providers: [
        provideHttpClient(),
        provideRouter([
          {
            ...shell,
            canMatch: [matchProjectVisitor],
            providers: [
              ProjectAccessContext,
              {
                provide: PublicProjectSessionService,
                useValue: {
                  unavailable: signal(false),
                  allowedActions: signal([]),
                  views: publicViews
                }
              }
            ]
          },
          shell
        ]),
        { provide: Store, useValue: { token: 'signed in', user$, selectedOrganization$ } },
        {
          provide: XpertProjectFacade,
          useValue: {
            project,
            releaseProject: jest.fn(),
            projectLoading,
            projectError: signal(null),
            projectAccess: signal({ capabilities: { canRead: true } }),
            loadProject: (id: string) => project.set({ id, name: 'Project' })
          }
        },
        { provide: XpertProjectApiService, useValue: {} },
        { provide: ViewExtensionApiService, useValue: api },
        { provide: ToastrService, useValue: {} },
        { provide: Dialog, useValue: {} },
        { provide: XpertProjectService, useValue: {} },
        { provide: ChatConversationService, useValue: {} }
      ]
    })
    harness = await RouterTestingHarness.create()
  })
  afterEach(() => {
    TestBed.resetTestingModule()
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
  })

  it('loads only visited tabs, keeps the same documents through ordinary routing, and signals visibility', async () => {
    await visit('one')
    expect(frames()).toHaveLength(0)
    await visit('one/timeline')
    expect(frames()).toHaveLength(1)
    const [timeline] = frames()
    const send = ready(timeline)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'init', visible: true }), '*')
    send.mockClear()
    await visit('one/assets')
    expect(frames()).toHaveLength(2)
    expect(timeline.closest('[hidden]')).not.toBeNull()
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'visibility', visible: false }), '*')
    await visit('one/config')
    const originals = frames()
    expect(originals).toHaveLength(3)
    await visit('one/tasks')
    expect(frames().every((frame) => frame.closest('[hidden]'))).toBe(true)
    for (const path of ['timeline', 'files', 'config', 'timeline']) {
      await visit('one/' + path)
      expect(frames().filter((frame) => !frame.closest('[hidden]'))).toHaveLength(1)
      frames().forEach((frame, i) => expect(frame).toBe(originals[i]))
    }
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'visibility', visible: true }), '*')
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'init' }), '*')
    expect(api.getSlotViews).toHaveBeenCalledTimes(3)
    expect(api.getRemoteComponentEntry).toHaveBeenCalledTimes(3)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it('retains the library document without rediscovery or reinitializing on tab and chat changes', async () => {
    await visit('one')
    expect(api.getSlotViews).not.toHaveBeenCalled()
    await visit('one/library')
    expect(frames()).toHaveLength(1)
    const [library] = frames()
    const send = ready(library)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'init', visible: true }), '*')
    send.mockClear()
    await visit('one/timeline?view=another-tab&viewSelection=other')
    expect(library.closest('[hidden][inert]')).not.toBeNull()
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'visibility', visible: false }), '*')
    await visit('one/tasks')
    await visit('one/library?chat=open')
    await visit('one/library')
    expect(frames().find((frame) => !frame.closest('[hidden]'))).toBe(library)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'visibility', visible: true }), '*')
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'init' }), '*')
    expect(api.getSlotViews.mock.calls.filter((call) => call[2] === 'project.content')).toHaveLength(1)
    expect(api.getRemoteComponentEntry).toHaveBeenCalledTimes(2)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    await visit('one/library?view=library&viewSelection=folder')
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'init', initialQuery: expect.objectContaining({ selectionId: 'folder' }) }),
      '*'
    )
    await visit('two/library')
    expect(library.isConnected).toBe(false)
    expect(frames()).toHaveLength(1)
    expect(api.getSlotViews).toHaveBeenLastCalledWith('project', 'two', 'project.content')
  })

  it('finishes pending discovery with the original target even when another tab changes the URL', async () => {
    const response = new Subject<ReturnType<typeof slotManifest>[]>()
    api.getSlotViews.mockReturnValueOnce(response)
    await visit('one/library?viewSelection=folder')
    await visit('one/tasks?view=unrelated')
    response.next([slotManifest('project.content')])
    await settle()
    expect(frames()).toHaveLength(0)
    await visit('one/library?viewSelection=folder')
    const send = ready(frames()[0])
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'init', initialQuery: expect.objectContaining({ selectionId: 'folder' }) }),
      '*'
    )
    expect(api.getSlotViews).toHaveBeenCalledTimes(1)
  })

  async function openDirtyEditor() {
    const entry = slotManifest('project.content')
    const editor = { ...entry, key: 'editor', workbench: { openMode: 'on-demand' } }
    api.getSlotViews.mockReturnValueOnce(of([entry, editor]))
    await visit('one/library')
    const [library] = frames()
    const send = ready(library)
    send.mockClear()
    const resourceId = 'f0f07e56-501c-4369-81f2-9377d8e5bb86'
    const url = 'one/library?view=editor&viewSelection=' + resourceId
    const shell = await visit(url)
    const content = harness.routeDebugElement!.query(By.directive(XpertProjectContentComponent))
    const component = content.injector.get(XpertProjectContentComponent)
    const commands = content.injector.get(ViewClientCommandRegistry)
    const context = { hostType: 'project', hostId: 'one', viewKey: 'editor', manifest: component.manifest()! }
    const status = (dirty: boolean) => commands.execute('workbench.content.status', { dirty, resourceId }, context)
    const editorFrame = frames()[1]
    const prepare = jest.spyOn(component.frames()[1], 'prepareEditorClose').mockResolvedValue(false)
    expect(await status(true)).toEqual({ success: true })
    return { shell, library, send, url, resourceId, component, status, editorFrame, prepare }
  }

  it('checks the current editor before a project refresh can tear down its frame', async () => {
    const { shell, resourceId, editorFrame, prepare } = await openDirtyEditor()
    const load = jest.spyOn(TestBed.inject(XpertProjectFacade), 'loadProject').mockImplementation(async () => {
      projectLoading.set(true)
      return null
    })
    await shell.retryProject()
    await settle()
    expect(prepare).toHaveBeenCalledWith(resourceId)
    expect(load).not.toHaveBeenCalled()
    expect(editorFrame.isConnected).toBe(true)
    prepare.mockResolvedValue(true)
    await shell.retryProject()
    await settle()
    expect(load).toHaveBeenCalledWith('one')
    expect(editorFrame.isConnected).toBe(false)
  })

  it('accepts a save acknowledgement even when the clean status only arrives after the tab is hidden', async () => {
    const { url, status, editorFrame, prepare } = await openDirtyEditor()
    prepare.mockResolvedValueOnce(true)
    await visit('one/tasks')
    expect(await status(false)).toMatchObject({ success: false })
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(false)
    await visit(url)
    expect(frames()[1]).toBe(editorFrame)
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('does not clear a newer edit when the previous save is acknowledged', async () => {
    const { component, status, prepare } = await openDirtyEditor()
    let acknowledge!: (ready: boolean) => void
    prepare.mockImplementationOnce(() => new Promise<boolean>((resolve) => (acknowledge = resolve)))
    const pending = component.prepareLeave()
    await status(true)
    acknowledge(true)
    expect(await pending).toBe(false)
    expect(await component.prepareLeave()).toBe(false)
    expect(prepare).toHaveBeenCalledTimes(2)
  })

  it('keeps the library when opening an editor and still blocks leaving with unsaved changes', async () => {
    const { library, send, url, resourceId, status, editorFrame, prepare } = await openDirtyEditor()
    expect(await TestBed.inject(Router).navigateByUrl('/project/one/timeline')).toBe(false)
    expect(prepare).toHaveBeenCalledWith(resourceId)
    expect(await status(false)).toEqual({ success: true })
    await visit('one/tasks')
    expect(await status(true)).toMatchObject({ success: false })
    await visit(url)
    expect(frames()[1]).toBe(editorFrame)
    await visit('one/library')
    expect(editorFrame.isConnected).toBe(false)
    expect(frames()[0]).toBe(library)
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'init' }), '*')
    expect(api.getSlotViews).toHaveBeenCalledTimes(1)
    expect(api.getRemoteComponentEntry).toHaveBeenCalledTimes(2)
  })

  it('isolates PUBLIC frames from the signed-in project and keeps them across granted tabs only', async () => {
    const id = '00000000-0000-4000-8000-000000000001'
    const member = await visit(id + '/timeline')
    const [original] = frames()
    expect(member.readOnly()).toBe(false)
    const visitor = await visit(id + '/timeline?access=public&chat=open')
    expect(visitor.readOnly()).toBe(true)
    expect(original.isConnected).toBe(false)
    expect(harness.routeNativeElement!.querySelector('#project-experts-panel')).toBeNull()
    const [timeline] = frames()
    await visit(id + '/files?access=public')
    await visit(id + '/config?access=public')
    await visit(id + '/library?access=public')
    const library = frames().find((frame) => !frame.closest('[hidden]'))!
    expect(frames()).toHaveLength(4)
    for (const frame of frames()) {
      expect(frame.getAttribute('sandbox')).toContain('allow-scripts')
      expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin')
    }
    user$.next(null)
    await visit(id + '/timeline?access=public')
    expect(frames()[0]).toBe(timeline)
    expect(library.isConnected).toBe(true)
    publicViews.update((grants) => grants.filter((grant) => grant.slot !== 'project.content'))
    await settle()
    expect(library.isConnected).toBe(false)
    expect(frames()).toHaveLength(3)
    user$.next({ id: 'first' })
    await visit(id + '/timeline')
    expect(timeline.isConnected).toBe(false)
    expect(frames()).toHaveLength(1)
    expect(frames()[0].getAttribute('sandbox')).toContain('allow-same-origin')
  })

  it('uses one tasks frame for timeline and pipeline deep links', async () => {
    await visit('one/timeline')
    const [timeline] = frames()
    const send = ready(timeline)
    const pipelineNodeId = '45123b96-3d55-4321-91d3-9123acb31380'
    const shell = await visit('one/pipelines?pipelineNodeId=' + pipelineNodeId)
    expect(shell.activeTab()).toBe('timeline')
    expect(frames()[0]).toBe(timeline)
    expect(api.getRemoteComponentEntry).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'init',
        initialQuery: { parameters: { initialTab: 'pipeline', pipelineNodeId } }
      }),
      '*'
    )
    send.mockClear()
    await visit('one/files')
    await visit('one/config')
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'init' }), '*')
  })

  it('discards retained frames on project, account, organization, loading and logout boundaries', async () => {
    await visit('one/config')
    await visit('one/files')
    const originals = frames()
    await visit('two/files')
    expect(frames()).toHaveLength(1)
    expect(originals.every((frame) => !frame.isConnected)).toBe(true)
    expect(api.getSlotViews).toHaveBeenLastCalledWith('project', 'two', 'project.files', {})
    const [files] = frames()
    user$.next({ id: 'second' })
    await settle()
    expect(frames()[0]).not.toBe(files)
    const [next] = frames()
    selectedOrganization$.next({ id: 'changed' })
    await settle()
    expect(frames()[0]).not.toBe(next)
    projectLoading.set(true)
    await settle()
    expect(frames()).toHaveLength(0)
    projectLoading.set(false)
    await settle()
    expect(frames()).toHaveLength(1)
    user$.next(null)
    await settle()
    expect(frames()).toHaveLength(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(jest.mocked(URL.createObjectURL).mock.calls.length)
  })
})
