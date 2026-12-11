import { Dialog } from '@angular/cdk/dialog'
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { PluginAPIService, Store } from '@cloud/app/@core/state'
import type {
  PendingPluginRuntimeConvergence,
  PendingPluginRuntimeRestart
} from '@cloud/app/@core/services/plugin-restart-storage'
import { TranslateModule } from '@ngx-translate/core'
import {
  type IPluginDescriptor,
  type IPluginUpdateResult,
  type IRuntimePluginRequirement,
  RequestScopeLevel
} from '@xpert-ai/contracts'
import { BehaviorSubject, Subject } from 'rxjs'
import { PluginOperationsService } from './plugin-operations.service'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'

describe('installed plugin operations through the existing HTTP API', () => {
  const scope = new BehaviorSubject({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-1' })
  const user = new BehaviorSubject({ id: 'user-1', tenantId: 'tenant-1' })
  const runtime = {
    completedGeneration: signal(0),
    completedRequirements: signal<IRuntimePluginRequirement[]>([]),
    pending: signal<PendingPluginRuntimeRestart | null>(null),
    convergence: signal<PendingPluginRuntimeConvergence | null>(null),
    trackPluginConvergence: jest.fn(),
    markRequired: jest.fn(),
    prompt: jest.fn()
  }
  const dialog = { open: jest.fn() }
  let service: PluginOperationsService
  let http: HttpTestingController
  let confirmation: Subject<boolean>
  const plugin = (name: string, scopeKey = 'org-1'): IPluginDescriptor => ({
    name,
    scopeKey,
    organizationId: scopeKey,
    meta: { name },
    level: 'organization',
    isGlobal: false,
    effectiveInCurrentScope: true,
    canUpdate: true,
    hasUpdate: true,
    canRefresh: true,
    canUninstall: true
  })
  const result = (name: string, extra: Partial<IPluginUpdateResult> = {}): IPluginUpdateResult => ({
    success: true,
    name,
    packageName: name,
    organizationId: 'org-1',
    currentVersion: '2.0.0',
    updated: true,
    ...extra
  })
  const requirement = (name: string): IRuntimePluginRequirement => ({
    scopeKey: 'org-1',
    pluginName: name,
    version: '2.0.0',
    state: 'loaded'
  })

  beforeEach(() => {
    scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-1' })
    user.next({ id: 'user-1', tenantId: 'tenant-1' })
    runtime.completedGeneration.set(0)
    runtime.completedRequirements.set([])
    runtime.pending.set(null)
    runtime.convergence.set(null)
    jest.clearAllMocks()
    confirmation = new Subject<boolean>()
    dialog.open.mockReturnValue({ closed: confirmation })
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        PluginAPIService,
        PluginOperationsService,
        {
          provide: Store,
          useValue: {
            user$: user,
            activeScope: scope.value,
            selectActiveScope: () => scope,
            selectOrganizationId: () => new BehaviorSubject('org-1')
          }
        },
        { provide: Dialog, useValue: dialog },
        { provide: PluginRuntimeRestartService, useValue: runtime }
      ]
    })
    service = TestBed.inject(PluginOperationsService)
    http = TestBed.inject(HttpTestingController)
    TestBed.tick()
  })

  afterEach(() => {
    http.verify()
    TestBed.resetTestingModule()
  })

  it.each([
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0]
  ])('keeps all three updates independent when responses finish in order %j, %j, %j', async (first, second, third) => {
    const plugins = ['A', 'B', 'C'].map((name) => plugin(name))
    const work = plugins.map((item) => service.update(item))
    const requests = http.match('/api/plugin/update')
    expect(requests.map((request) => request.request.body.pluginName)).toEqual(['A', 'B', 'C'])
    expect(plugins.map((item) => service.busy(item))).toEqual([true, true, true])
    const done = new Set<number>()
    for (const index of [first, second, third]) {
      requests[index].flush(result(plugins[index].name))
      await work[index]
      done.add(index)
      plugins.forEach((item, position) => {
        expect(service.state(item)?.phase).toBe(done.has(position) ? 'succeeded' : 'running')
      })
    }
    expect(service.installedRevision()).toBe(3)
  })

  it('rejects duplicate clicks and refresh/uninstall while that plugin is updating', async () => {
    const a = plugin('A')
    const work = service.update(a)
    await service.update({ ...a })
    await service.refresh(a)
    await service.uninstall(a)
    const request = http.expectOne('/api/plugin/update')
    expect(dialog.open).not.toHaveBeenCalled()
    http.expectNone('/api/plugin/refresh')
    http.expectNone('/api/plugin/uninstall')
    request.flush(result('A'))
    await work
  })

  it('keeps the original failure on its card while another update finishes, and permits an explicit retry', async () => {
    const a = plugin('A'),
      b = plugin('B')
    const first = service.update(a),
      second = service.update(b)
    const requests = http.match('/api/plugin/update')
    requests[0].flush({ message: 'Registry rejected this package' }, { status: 400, statusText: 'Bad Request' })
    await first
    expect(service.state(a)).toMatchObject({ phase: 'failed', error: 'Registry rejected this package' })
    expect(service.busy(b)).toBe(true)
    const retry = service.update(a)
    requests[1].flush(result('B'))
    await second
    expect(service.state(a)?.phase).toBe('running')
    http.expectOne('/api/plugin/update').flush(result('A'))
    await retry
    expect(service.state(a)?.phase).toBe('succeeded')
  })

  it('retains failures after other requests succeed', async () => {
    const a = plugin('A'),
      b = plugin('B')
    const first = service.update(a),
      second = service.update(b)
    const requests = http.match('/api/plugin/update')
    requests[0].flush({ message: 'Install timed out' }, { status: 400, statusText: 'Bad Request' })
    requests[1].flush(result('B'))
    await Promise.all([first, second])
    expect(service.state(a)).toMatchObject({ phase: 'failed', error: 'Install timed out' })
    expect(service.state(b)?.phase).toBe('succeeded')
  })

  it('keeps two installations of the same package in different scopes independent', async () => {
    const a = plugin('A'),
      global = plugin('A', 'tenant:tenant-1:global')
    const first = service.update(a),
      second = service.update(global)
    const requests = http.match('/api/plugin/update')
    requests[0].flush(result('A'))
    await first
    expect(service.busy(global)).toBe(true)
    requests[1].flush(result('A'))
    await second
  })

  it.each(['organization', 'account'])('isolates late results after switching %s', async (change) => {
    const a = plugin('A')
    const first = service.update(a)
    const old = http.expectOne('/api/plugin/update')
    if (change === 'organization') scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-2' })
    else user.next({ id: 'user-2', tenantId: 'tenant-2' })
    TestBed.tick()
    const second = service.update(a)
    const current = http.expectOne('/api/plugin/update')
    old.flush(result('A', { runtimeConvergence: { generation: 7 }, runtimeRequirements: [requirement('A')] }))
    await first
    expect(service.state(a)?.phase).toBe('running')
    expect(service.installedRevision()).toBe(0)
    expect(runtime.trackPluginConvergence).not.toHaveBeenCalled()
    current.flush(result('A'))
    await second
    expect(service.installedRevision()).toBe(1)
  })

  it('resumes a completed response in its original scope without resubmitting the installation', async () => {
    const a = plugin('A'),
      work = service.update(a)
    const request = http.expectOne('/api/plugin/update')
    scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-2' })
    TestBed.tick()
    request.flush(result('A', { runtimeConvergence: { generation: 8 } }))
    await work
    scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-1' })
    TestBed.tick()
    await service.update(a)
    http.expectNone('/api/plugin/update')
    expect(runtime.trackPluginConvergence).toHaveBeenCalledTimes(1)
    expect(service.state(a)?.phase).toBe('applying')
  })

  it('holds the same-plugin guard through confirmation and releases it on cancellation', async () => {
    const a = plugin('A'),
      work = service.uninstall(a)
    await service.uninstall(a)
    await service.update(a)
    await service.refresh(a)
    expect(dialog.open).toHaveBeenCalledTimes(1)
    expect(service.state(a)?.phase).toBe('confirming')
    confirmation.next(false)
    confirmation.complete()
    await work
    expect(service.busy(a)).toBe(false)
    http.expectNone('/api/plugin/update')
  })

  it('does not send a confirmed uninstall into a newly selected organization', async () => {
    const work = service.uninstall(plugin('A'))
    scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-2' })
    confirmation.next(true)
    confirmation.complete()
    await work
    http.expectNone('/api/plugin/uninstall')
  })

  it('uses the existing scoped uninstall endpoint once and keeps another plugin updating', async () => {
    const a = plugin('A'),
      b = plugin('B')
    const removing = service.uninstall(a),
      updating = service.update(b)
    confirmation.next(true)
    confirmation.complete()
    await Promise.resolve()
    const removal = http.expectOne('/api/plugin/uninstall')
    expect(removal.request.method).toBe('DELETE')
    expect(removal.request.body).toEqual({ names: ['A'], organizationId: 'org-1', scopeKey: 'org-1' })
    removal.flush({ success: true })
    await removing
    expect(service.busy(b)).toBe(true)
    http.expectOne('/api/plugin/update').flush(result('B'))
    await updating
  })

  it('waits for runtime convergence before presenting success or allowing another update', async () => {
    const a = plugin('A'),
      work = service.update(a)
    http.expectOne('/api/plugin/update').flush(
      result('A', {
        runtimeConvergence: { generation: 9 },
        runtimeRequirements: [requirement('A')]
      })
    )
    await work
    expect(service.state(a)?.phase).toBe('applying')
    expect(service.activatedRevision()).toBe(0)
    await service.update(a)
    http.expectNone('/api/plugin/update')
    runtime.completedGeneration.set(8)
    expect(service.busy(a)).toBe(true)
    runtime.completedGeneration.set(9)
    expect(service.state(a)?.phase).toBe('succeeded')
  })

  it('retains completed cards when returning to a scope after its runtime monitor has cleared', async () => {
    const a = plugin('A'),
      work = service.update(a)
    http.expectOne('/api/plugin/update').flush(result('A', { runtimeConvergence: { generation: 9 } }))
    await work
    runtime.completedGeneration.set(9)
    TestBed.tick()
    scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-2' })
    runtime.completedGeneration.set(0)
    TestBed.tick()
    scope.next({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-1' })
    TestBed.tick()
    expect(service.state(a)?.phase).toBe('succeeded')
    expect(service.busy(a)).toBe(false)
  })

  it('shows manual activation and its failure separately from successful installation', async () => {
    const a = plugin('A'),
      work = service.refresh(a)
    http
      .expectOne('/api/plugin/refresh')
      .flush(result('A', { restartRequired: true, runtimeRequirements: [requirement('A')] }))
    await work
    expect(service.state(a)?.phase).toBe('restart_required')
    runtime.pending.set({
      pluginNames: ['A'],
      requestedAt: 'now',
      runtimeRequirements: [requirement('A')],
      status: 'failed',
      error: 'Replica could not load A'
    })
    expect(service.state(a)).toMatchObject({ phase: 'failed', error: 'Replica could not load A' })
    runtime.completedRequirements.set([requirement('B')])
    expect(service.state(a)?.phase).toBe('failed')
    runtime.completedRequirements.set([requirement('A')])
    expect(service.state(a)?.phase).toBe('succeeded')
  })
})
