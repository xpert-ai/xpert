import { Dialog } from '@angular/cdk/dialog'
import { Component, signal } from '@angular/core'
import { DeferBlockBehavior, TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, of } from 'rxjs'
import {
  ChatConversationService,
  Store,
  ToastrService,
  ViewExtensionApiService,
  XpertProjectService
} from '@cloud/app/@core'
import { PROJECT_CONFIGURATION_VIEW } from '@xpert-ai/contracts'
import { XpertProjectApiService } from './project-api.service'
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
    ['project.files', 'platform.workspace-files__files'],
    ['project.configuration', PROJECT_CONFIGURATION_VIEW]
  ])
  const user$ = new BehaviorSubject<{ id: string } | null>(null)
  const selectedOrganization$ = new BehaviorSubject({ id: 'org' })
  const project = signal({ id: 'one', name: 'Project' })
  const projectLoading = signal(false)
  const api = {
    getSlotViews: jest.fn((_host, _project, slot: string) =>
      of([
        {
          key: keys.get(slot),
          slot,
          title: { en_US: slot },
          hostType: 'project',
          source: { provider: 'example' },
          dataSource: { mode: 'platform', querySchema: { supportsParameters: true } },
          view: { type: 'remote_component', component: { isolation: 'iframe', entry: slot } }
        }
      ])
    ),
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
                  views: signal([
                    { slot: 'task.management' },
                    { slot: 'project.files' },
                    { slot: 'project.configuration' }
                  ])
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
    expect(frames()).toHaveLength(3)
    for (const frame of frames()) {
      expect(frame.getAttribute('sandbox')).toContain('allow-scripts')
      expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin')
    }
    user$.next(null)
    await visit(id + '/timeline?access=public')
    expect(frames()[0]).toBe(timeline)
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
