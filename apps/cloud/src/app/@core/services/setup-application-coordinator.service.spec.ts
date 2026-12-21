import { Dialog } from '@angular/cdk/dialog'
import { HttpErrorResponse } from '@angular/common/http'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import type { PluginApplicationDetail, SetupApplicationCatalogItem } from '@xpert-ai/contracts'
import { of, Subject, throwError } from 'rxjs'
import { Store } from '@cloud/app/@core/state'
import { PluginApplicationService } from './plugin-application.service'
import { SetupApplicationsService } from './setup-applications.service'
import { PluginRuntimeRestartService, type PendingPluginRuntimeRestart } from './plugin-runtime-restart.service'
import { SetupApplicationFlowService } from './setup-application-flow.service'
import { integrationChoice, integrationSelections } from '@cloud/app/@shared/applications/app-system-integrations.util'
import { applicationSetupDefaults } from './setup-application-defaults'
import { SetupApplicationCoordinator } from './setup-application-coordinator.service'

describe('shared inline application setup', () => {
  const item: SetupApplicationCatalogItem = {
    id: 'plugin:app',
    pluginName: 'plugin',
    appName: 'app',
    displayName: 'App',
    availability: 'installable'
  }
  const available = { ...item, availability: 'available' as const }
  const detail: PluginApplicationDetail = {
    application: {
      id: item.id,
      pluginName: 'plugin',
      appName: 'app',
      displayName: 'App',
      scope: 'organization',
      assistantTemplateKey: 'assistant',
      config: {
        scope: 'organization',
        assistantTemplateKey: 'assistant',
        workspace: { mode: 'dedicated', name: 'App' }
      }
    },
    composition: [],
    status: { appId: item.id, status: 'not_installed' },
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
  }
  it('renders the first integration form, sends only IDs and reuses verified saved choices', () => {
    const selected = {
      kind: 'document-transformer' as const,
      transformerType: 'parser',
      transformerIntegration: 'connection'
    }
    const options = [{ ...selected, provider: 'provider', name: 'Reader' }]
    const requirement = { key: 'reader', kind: selected.kind, optional: false, label: 'Reader', options }
    const preflight = { ...detail.preflight, systemIntegrationRequirements: [requirement] }
    expect(applicationSetupDefaults({ ...detail, preflight }, 'first')).toBeNull()
    expect(integrationSelections([requirement])).toEqual({ reader: selected })
    expect(
      applicationSetupDefaults(
        { ...detail, preflight: { ...preflight, systemIntegrationRequirements: [{ ...requirement, selected }] } },
        'repair'
      )
    ).toMatchObject({ systemIntegrations: { reader: selected } })
  })

  it('keeps optional integrations empty and prioritizes explicit choices over saved choices', () => {
    const selected = { kind: 'integration' as const, integrationId: 'one' }
    const saved = { ...selected, provider: 'provider', name: 'A' }
    const other = { ...saved, integrationId: 'two' }
    const requirement = { key: 'data', kind: selected.kind, label: 'Data', optional: true, options: [saved] }
    expect(integrationSelections([requirement])).toEqual({})
    expect(integrationSelections([{ ...requirement, optional: false, options: [saved, other] }])).toEqual({})
    expect(
      integrationSelections(
        [{ ...requirement, options: [saved, other], selected }],
        new Map([['data', integrationChoice(other)]])
      )
    ).toEqual({ data: { kind: 'integration', integrationId: 'two' } })
  })

  const store = {
    user: { id: 'user', tenantId: 'tenant' },
    activeScope: { level: 'organization', organizationId: 'default' }
  }
  const api = { ensurePlugin: jest.fn() }
  const apps = { getDetail: jest.fn(), initialize: jest.fn() }
  const pending = signal<PendingPluginRuntimeRestart | null>(null)
  const runtime = {
    pending,
    convergence: signal(null),
    requiresManualRestart: jest.fn(),
    isApplyingInBackground: jest.fn(),
    canRestart: jest.fn(),
    markRequired: jest.fn(),
    trackPluginConvergence: jest.fn(),
    confirmAndRestart: jest.fn()
  }
  let coordinator: SetupApplicationCoordinator
  let flows: SetupApplicationFlowService
  beforeEach(() => {
    jest.useFakeTimers()
    jest.resetAllMocks()
    sessionStorage.clear()
    pending.set(null)
    store.activeScope.organizationId = 'default'
    runtime.requiresManualRestart.mockReturnValue(false)
    runtime.isApplyingInBackground.mockReturnValue(false)
    runtime.canRestart.mockReturnValue(true)
    runtime.confirmAndRestart.mockResolvedValue(undefined)
    api.ensurePlugin.mockReturnValue(of({ success: true }))
    apps.getDetail.mockReturnValue(of(structuredClone(detail)))
    apps.initialize.mockReturnValue(of({ appId: item.id, status: 'ready' }))
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        SetupApplicationCoordinator,
        { provide: Store, useValue: store },
        { provide: SetupApplicationsService, useValue: api },
        { provide: PluginApplicationService, useValue: apps },
        { provide: Dialog, useValue: {} },
        { provide: PluginRuntimeRestartService, useValue: runtime }
      ]
    })
    coordinator = TestBed.inject(SetupApplicationCoordinator)
    flows = TestBed.inject(SetupApplicationFlowService)
  })
  afterEach(() => {
    TestBed.resetTestingModule()
    jest.useRealTimers()
  })
  const flush = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve()
  }

  it('installs and initializes with one intent in the organization without navigating', async () => {
    await coordinator.start(item)
    expect(api.ensurePlugin).toHaveBeenCalledTimes(1)
    expect(apps.initialize).toHaveBeenCalledTimes(1)
    expect(apps.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginName: 'plugin',
        appName: 'app',
        installationScope: 'organization',
        operationId: expect.any(String)
      })
    )
    expect(coordinator.progress()[item.id].stage).toBe('ready')
    expect(flows.get('plugin', 'app')).toBeNull()
  })

  it('installs for the inline panel without initializing even when defaults are usable', async () => {
    await coordinator.prepare(item)
    expect(api.ensurePlugin).toHaveBeenCalledTimes(1)
    expect(apps.initialize).not.toHaveBeenCalled()
    expect(coordinator.progress()[item.id]).toEqual({ stage: 'configuring', busy: false, error: undefined })
    expect(flows.get('plugin', 'app')?.phase).toBe('configuring')
    expect(coordinator.completedRevision()).toBe(1)
  })

  it('notifies only the application whose installation or initialization changed', async () => {
    await coordinator.prepare(item)
    const firstKey = JSON.stringify([item.pluginName, item.appName])
    expect(coordinator.applicationRevisions()).toEqual({ [firstKey]: 1 })
    const second = { ...available, id: 'plugin:other', appName: 'other' }
    coordinator.acceptStatus(second, { appId: second.id, status: 'ready' })
    expect(coordinator.applicationRevisions()).toEqual({
      [firstKey]: 1,
      [JSON.stringify([second.pluginName, second.appName])]: 1
    })
    expect(coordinator.completedRevision()).toBe(2)
  })

  it('resumes inline activation at configuration without replaying initialization', async () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'activating')
    coordinator.resume(available, 'inline')
    await flush()
    expect(apps.initialize).not.toHaveBeenCalled()
    expect(api.ensurePlugin).not.toHaveBeenCalled()
    expect(coordinator.progress()[item.id].stage).toBe('configuring')
  })

  it('keeps polling startup proxy errors beyond five minutes and recovers without repeating installation', async () => {
    apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })))
    const run = coordinator.prepare(item)
    await flush()
    const operationId = flows.get('plugin', 'app')?.operationId
    expect(coordinator.progress()[item.id]).toEqual({ stage: 'restarting', busy: true, error: undefined })
    await jest.advanceTimersByTimeAsync(6 * 60_000)
    expect(coordinator.progress()[item.id]).toEqual({ stage: 'restarting', busy: true, error: undefined })
    expect(apps.getDetail.mock.calls.length).toBeGreaterThan(200)
    expect(flows.get('plugin', 'app')).toMatchObject({ phase: 'restarting', operationId })
    apps.getDetail.mockReturnValue(of(structuredClone(detail)))
    await jest.advanceTimersByTimeAsync(1500)
    await run
    expect(coordinator.progress()[item.id].stage).toBe('configuring')
    expect(api.ensurePlugin).toHaveBeenCalledTimes(1)
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it('resumes persisted restart polling without reinstalling or prompting again', async () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'restarting')
    apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })))
    coordinator.resume(item, 'inline')
    await flush()
    expect(coordinator.progress()[item.id]).toMatchObject({ stage: 'restarting', busy: true })
    expect(api.ensurePlugin).not.toHaveBeenCalled()
    expect(runtime.confirmAndRestart).not.toHaveBeenCalled()
    apps.getDetail.mockReturnValue(of(structuredClone(detail)))
    await jest.advanceTimersByTimeAsync(1500)
    expect(coordinator.progress()[item.id].stage).toBe('configuring')
    expect(flows.get('plugin', 'app')?.operationId).toBe(flow.operationId)
  })

  it('ensures newly discovered missing dependencies when resuming an already installed app', async () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'restarting')
    coordinator.resume({ ...item, dependenciesMissing: true }, 'inline')
    await flush()
    expect(api.ensurePlugin).toHaveBeenCalledTimes(1)
    expect(coordinator.progress()[item.id].stage).toBe('configuring')
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it('rechecks plugins without replaying an installation or treating a blocked app as ready', () => {
    const flow = flows.begin('plugin', 'app')
    coordinator.resume(item, 'recheck')
    const initialized = {
      ...available,
      application: {
        application: detail.application,
        marketplace: { tags: [] },
        status: { appId: item.id, status: 'ready' as const }
      }
    }
    coordinator.resume({ ...initialized, availability: 'unavailable' }, 'inline')
    coordinator.resume({ ...initialized, availability: 'activating' }, 'recheck')
    expect(flows.get('plugin', 'app')?.operationId).toBe(flow.operationId)
    expect(coordinator.progress()[item.id]).toBeUndefined()
    coordinator.resume(initialized, 'recheck')
    expect(coordinator.progress()[item.id].stage).toBe('ready')
    expect(flows.get('plugin', 'app')).toBeNull()
    expect(api.ensurePlugin).not.toHaveBeenCalled()
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it('clears a resolved plugin failure on recheck without submitting the application form', () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'failed', 'Missing dependency')
    coordinator.resume(item, 'inline')
    expect(coordinator.progress()[item.id].error).toBe('Missing dependency')
    coordinator.resume(
      {
        ...available,
        application: { application: detail.application, marketplace: { tags: [] }, status: detail.status }
      },
      'recheck'
    )
    expect(coordinator.progress()[item.id]).toEqual({ stage: 'configuring', busy: false, error: undefined })
    expect(flows.get('plugin', 'app')?.operationId).toBe(flow.operationId)
    expect(api.ensurePlugin).not.toHaveBeenCalled()
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it('clears an obsolete activation failure after the installed app becomes accessible', async () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'failed', 'Previous detail request failed')
    coordinator.resume(
      {
        ...available,
        application: { application: detail.application, marketplace: { tags: [] }, status: detail.status }
      },
      'inline'
    )
    await flush()
    expect(coordinator.progress()[item.id]).toEqual({ stage: 'configuring', busy: false, error: undefined })
    expect(flows.get('plugin', 'app')).toMatchObject({ phase: 'configuring', operationId: flow.operationId })
    expect(api.ensurePlugin).not.toHaveBeenCalled()
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it('retains authoritative initialization failures on reload', async () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'failed', 'Application configuration rejected')
    coordinator.resume(
      {
        ...available,
        application: {
          application: detail.application,
          marketplace: { tags: [] },
          status: { appId: item.id, status: 'failed' }
        }
      },
      'inline'
    )
    await flush()
    expect(coordinator.progress()[item.id]).toMatchObject({
      stage: 'failed',
      error: 'Application configuration rejected'
    })
    expect(apps.getDetail).not.toHaveBeenCalled()
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it('shows an active runtime restart while waiting for the application endpoint', async () => {
    pending.set({ pluginNames: ['plugin'], requestedAt: new Date().toISOString(), status: 'in_progress' })
    runtime.isApplyingInBackground.mockReturnValue(true)
    apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })))
    const run = coordinator.prepare(item)
    await flush()
    expect(coordinator.progress()[item.id]).toMatchObject({ stage: 'restarting', busy: true })
    apps.getDetail.mockReturnValue(of(structuredClone(detail)))
    await jest.advanceTimersByTimeAsync(1500)
    await run
    expect(coordinator.progress()[item.id].stage).toBe('configuring')
  })

  it('retries a stalled readiness request and stops polling after leaving the organization', async () => {
    const stalled = new Subject<PluginApplicationDetail>()
    apps.getDetail.mockReturnValue(stalled)
    const run = coordinator.prepare(item)
    await flush()
    await jest.advanceTimersByTimeAsync(10_000)
    expect(coordinator.progress()[item.id]).toMatchObject({ stage: 'restarting', busy: true })
    expect(stalled.observed).toBe(false)
    store.activeScope.organizationId = 'other'
    await jest.advanceTimersByTimeAsync(1500)
    await run
    expect(apps.getDetail).toHaveBeenCalledTimes(1)
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it('does not hide ordinary server errors when no plugin activation is pending', async () => {
    apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })))
    await coordinator.prepare(available)
    expect(coordinator.progress()[item.id].stage).toBe('failed')
    expect(apps.getDetail).toHaveBeenCalledTimes(1)
  })

  it('never times out while waiting for restart consent, then continues automatically', async () => {
    pending.set({ pluginNames: ['plugin'], requestedAt: new Date().toISOString(), runtimeRequirements: [] })
    runtime.requiresManualRestart.mockReturnValue(true)
    apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })))
    const run = coordinator.start(item)
    await flush()
    expect(runtime.confirmAndRestart).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(6 * 60_000)
    expect(coordinator.progress()[item.id].stage).toBe('waiting_restart')
    expect(apps.getDetail.mock.calls.length).toBeLessThan(30)
    expect(apps.initialize).not.toHaveBeenCalled()
    runtime.requiresManualRestart.mockReturnValue(false)
    apps.getDetail.mockReturnValue(of(structuredClone(detail)))
    pending.set(null)
    await jest.advanceTimersByTimeAsync(1500)
    await run
    expect(apps.initialize).toHaveBeenCalledTimes(1)
    expect(coordinator.progress()[item.id].stage).toBe('ready')
  })

  it('retains restart errors on the application card and does not prompt again on refresh', async () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'waiting_restart')
    pending.set({ pluginNames: ['plugin'], requestedAt: new Date().toISOString(), error: 'Replica failed readiness' })
    runtime.requiresManualRestart.mockReturnValue(true)
    apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })))
    coordinator.resume(item)
    await flush()
    expect(coordinator.progress()[item.id]).toMatchObject({
      stage: 'waiting_restart',
      error: 'Replica failed readiness'
    })
    expect(runtime.confirmAndRestart).not.toHaveBeenCalled()
  })

  it('continues when another administrator activates the plugin without granting runtime control', async () => {
    pending.set({ pluginNames: ['plugin'], requestedAt: new Date().toISOString() })
    runtime.requiresManualRestart.mockReturnValue(true)
    runtime.canRestart.mockReturnValue(false)
    apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404 })))
    const run = coordinator.start(item)
    await flush()
    expect(apps.initialize).not.toHaveBeenCalled()
    apps.getDetail.mockReturnValue(of(structuredClone(detail)))
    await jest.advanceTimersByTimeAsync(15_000)
    await run
    expect(runtime.confirmAndRestart).not.toHaveBeenCalled()
    expect(apps.initialize).toHaveBeenCalledTimes(1)
    expect(coordinator.progress()[item.id].stage).toBe('ready')
  })

  it('ignores restart requirements belonging to a different plugin', async () => {
    pending.set({ pluginNames: ['other'], requestedAt: new Date().toISOString(), error: 'Other plugin failed' })
    runtime.requiresManualRestart.mockReturnValue(true)
    await coordinator.start(available)
    expect(coordinator.progress()[item.id].stage).toBe('ready')
    expect(runtime.confirmAndRestart).not.toHaveBeenCalled()
  })

  it('does not reinstall an active plugin or duplicate concurrent clicks', async () => {
    const response = new Subject<PluginApplicationDetail>()
    apps.getDetail.mockReturnValue(response)
    const run = coordinator.start(available)
    await coordinator.start(available)
    response.next(structuredClone(detail))
    await run
    expect(api.ensurePlugin).not.toHaveBeenCalled()
    expect(apps.initialize).toHaveBeenCalledTimes(1)
  })

  it('opens the existing configuration dialog only when authorized defaults are incomplete', async () => {
    const missing = structuredClone(detail)
    missing.preflight.canInitialize = false
    missing.preflight.reason = 'primary_model_required'
    apps.getDetail.mockReturnValue(of(missing))
    const configure = jest.spyOn(coordinator, 'configure').mockResolvedValue(undefined)
    await coordinator.start(available)
    expect(configure).toHaveBeenCalled()
    expect(apps.initialize).not.toHaveBeenCalled()
    expect(coordinator.progress()[item.id].stage).toBe('configuring')
  })

  it('does not repeat an uncertain initialization after refresh', async () => {
    const flow = flows.begin('plugin', 'app')
    flows.update(flow, 'initializing')
    const running = structuredClone(detail)
    running.status.status = 'initializing'
    apps.getDetail.mockReturnValue(of(running))
    coordinator.resume(available)
    await flush()
    expect(flows.get('plugin', 'app')?.phase).toBe('initializing')
    const ready = structuredClone(detail)
    ready.status.status = 'ready'
    apps.getDetail.mockReturnValue(of(ready))
    await jest.advanceTimersByTimeAsync(1500)
    expect(apps.initialize).not.toHaveBeenCalled()
    expect(coordinator.progress()[item.id].stage).toBe('ready')
  })

  it('requires an explicit retry with the same intent after an unknown write outcome', async () => {
    apps.initialize.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })))
    await coordinator.start(available)
    const flow = flows.get('plugin', 'app')
    expect(flow?.phase).toBe('initializing')
    coordinator.resume(available)
    await flush()
    expect(apps.initialize).toHaveBeenCalledTimes(1)
    await coordinator.start(available)
    expect(apps.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ operationId: flow?.operationId }))
    expect(coordinator.progress()[item.id].stage).toBe('ready')
  })

  it('does not create resources after the active organization changes', async () => {
    const response = new Subject<PluginApplicationDetail>()
    apps.getDetail.mockReturnValue(response)
    const run = coordinator.start(available)
    store.activeScope.organizationId = 'other'
    response.next(structuredClone(detail))
    await run
    expect(apps.initialize).not.toHaveBeenCalled()
  })

  it.each([item, available])(
    'keeps authorization failures visible instead of polling them as activation delays (%s)',
    async (entry) => {
      apps.getDetail.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 403, statusText: 'Forbidden' })))
      await coordinator.start(entry)
      expect(coordinator.progress()[item.id].stage).toBe('failed')
      expect(apps.getDetail).toHaveBeenCalledTimes(1)
      expect(apps.initialize).not.toHaveBeenCalled()
    }
  )
})
