import { SetupApplicationFlowService } from '@cloud/app/@core/services/setup-application-flow.service'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { ZardAlertDialogService } from '@xpert-ai/headless-ui'
import { of, Subject, throwError } from 'rxjs'
import type { PluginApplicationDetail } from '@xpert-ai/contracts'
import { PluginApplicationService, ToastrService } from '@cloud/app/@core'
import { PluginAPIService } from '@cloud/app/@core/state'
import { ApplicationDetailComponent } from './app-detail.component'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { APPLICATION_SETUP_CONTEXT } from '@cloud/app/@shared/applications/app-setup-context'
import { ApplicationSetupDialogComponent } from '@cloud/app/@shared/applications/app-setup-dialog.component'
import { ApplicationSetupInlineComponent } from '@cloud/app/@shared/applications/app-setup-inline.component'
import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog'
import { OverlayContainer } from '@angular/cdk/overlay'
import { XpertToolsetService } from '@cloud/app/@core'

describe('shared application setup in onboarding', () => {
  const api = { getDetail: jest.fn(), initialize: jest.fn(), roleSharing: jest.fn(), roleSharingCandidates: jest.fn() }
  const flowService = { get: jest.fn(), begin: jest.fn(), update: jest.fn(), complete: jest.fn() }
  const router = { navigate: jest.fn().mockResolvedValue(true) }
  const toastr = { error: jest.fn(), success: jest.fn() }
  const detail: PluginApplicationDetail = {
    composition: [],
    application: {
      id: 'fixture:app',
      pluginName: 'fixture',
      appName: 'app',
      displayName: 'Example',
      scope: 'organization',
      assistantTemplateKey: 'assistant',
      config: {
        scope: ['personal', 'organization'],
        assistantTemplateKey: 'assistant',
        workspace: { mode: 'dedicated', name: 'Example' },
        entry: { type: 'assistant-chat' }
      }
    },
    status: { appId: 'fixture:app', status: 'not_installed' },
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
  beforeEach(() => {
    jest.clearAllMocks()
    flowService.get.mockReturnValue(null)
    api.getDetail.mockReturnValue(of(structuredClone(detail)))
    api.roleSharing.mockReturnValue(of({ canManage: true, canUseGroups: true, rows: {} }))
    api.initialize.mockReturnValue(of({ appId: detail.application.id, status: 'ready', assistantSlug: 'assistant' }))
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: SetupApplicationFlowService, useValue: flowService },
        { provide: PluginApplicationService, useValue: api },
        { provide: PluginAPIService, useValue: { getPluginComponents: () => of({ items: [] }) } },
        {
          provide: ApplicationScopeService,
          useValue: { key: signal('tenant:default-organization'), organizationName: signal('Default organization') }
        },
        { provide: Router, useValue: router },
        { provide: ToastrService, useValue: toastr },
        { provide: ZardAlertDialogService, useValue: {} },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              data: { applicationSetup: true },
              queryParamMap: convertToParamMap({ plugin: 'fixture', setup: '1' }),
              paramMap: convertToParamMap({ appName: 'app' })
            }
          }
        }
      ]
    })
  })

  it('never switches a dual-scope application to its preferred personal scope', async () => {
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    expect(api.getDetail).toHaveBeenCalledWith('fixture', 'app', 'organization')
    expect(component.installationScope()).toBe('organization')
    expect(component.installationScopes()).toEqual(['organization'])
    component.selectInstallationScope('personal')
    expect(component.installationScope()).toBe('organization')
  })

  function assignedDetail() {
    const input = structuredClone(detail)
    input.composition = [{ kind: 'assistant', key: 'assistant:primary', role: 'primary', title: 'Review' }]
    input.roleChoices = { 'assistant:primary': [{ key: 'reviewer', title: { en_US: 'Reviewer', zh_Hans: '复核' } }] }
    input.roleAssignments = { 'assistant:primary': { roleKey: 'reviewer', appointmentId: null } }
    return input
  }

  it('submits the explicitly confirmed suggestion and ignores undeclared choices', async () => {
    const input = assignedDetail()
    const flow = { pluginName: 'fixture', appName: 'app', phase: 'configuring', operationId: 'assigned-app' }
    flowService.get.mockReturnValue(flow)
    TestBed.inject(ActivatedRoute).snapshot.queryParamMap = convertToParamMap({
      plugin: 'fixture',
      setup: '1',
      flow: flow.operationId
    })
    api.getDetail.mockReturnValue(of(input))
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    component.selectResponsibility('assistant:primary', 'system')
    expect(component.assistantRoles()[0].roleKey).toBe('reviewer')
    expect(api.initialize).not.toHaveBeenCalled()
    await component.initialize()
    expect(api.initialize).toHaveBeenCalledWith(expect.objectContaining({ roleAssignments: input.roleAssignments }))
  })

  it('offers role selection for the authorized personal installation returned by the service', async () => {
    const input = assignedDetail()
    input.application.scope = 'personal'
    input.status.status = 'ready'
    input.preflight.scope = 'personal'
    input.preflight.canInitialize = false
    api.getDetail.mockReturnValue(of(input))
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    expect(component.assistantRoles()).toHaveLength(1)
    expect(component.canReconfigure()).toBe(true)
    expect(api.roleSharing).not.toHaveBeenCalled()
    await component.initialize()
    expect(api.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ installationScope: 'personal', roleAssignments: input.roleAssignments })
    )
  })

  const reviewer = { value: 'reviewer', label: 'Reviewer' }
  const group = { value: 'finance', label: 'Finance' }
  const roleKey = 'assistant:primary'
  function setupSharing() {
    const input = assignedDetail()
    input.status.status = 'ready'
    input.preflight.canInitialize = false
    input.roleAssignments![roleKey].appointmentId = 'active'
    api.getDetail.mockReturnValue(of(input))
    const sharing = {
      canManage: true,
      canUseGroups: true,
      rows: { [roleKey]: { users: [reviewer], groups: [group], revision: 'v1' } }
    }
    api.roleSharing.mockReturnValue(of(sharing))
    return { input, sharing }
  }

  it('initializes only changed recipients, then reads the saved selection after reconfiguration', async () => {
    const { input, sharing } = setupSharing()
    const app = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await app.load()
    expect(app.assistantRoles()[0].recipients.users).toEqual([reviewer])
    app.selectRecipients(roleKey, 'users', [])
    api.roleSharing.mockReturnValue(
      of({ ...sharing, rows: { [roleKey]: { users: [], groups: [group], revision: 'v2' } } })
    )
    await app.initialize()
    expect(api.initialize).toHaveBeenCalledWith(expect.objectContaining({ roleAssignments: input.roleAssignments }), {
      [roleKey]: { userIds: [], groupIds: [group.value], revision: 'v1' }
    })
    expect(app.assistantRoles()[0].recipients.users).toEqual([])
    expect(api.roleSharing).toHaveBeenCalledTimes(2)
    await app.initialize()
    expect(api.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ roleAssignments: input.roleAssignments }))
  })

  it('does not transfer access to a replacement role and restores the original selection on cancel', async () => {
    const { input } = setupSharing()
    input.roleChoices![roleKey].push({ key: 'analyst', title: { zh_Hans: '分析师', en_US: 'Analyst' } })
    const app = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await app.load()
    app.selectResponsibility(roleKey, 'analyst')
    expect(app.assistantRoles()[0]).toMatchObject({ replacingRole: true, recipients: { users: [], groups: [] } })
    await app.closeSetup()
    expect(app.assistantRoles()[0]).toMatchObject({
      replacingRole: false,
      recipients: { users: [reviewer], groups: [group] }
    })
    app.selectResponsibility(roleKey, 'analyst')
    app.selectRecipients(roleKey, 'users', [reviewer])
    await app.initialize()
    expect(api.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ roleAssignments: { [roleKey]: { roleKey: 'analyst', appointmentId: 'active' } } }),
      { [roleKey]: { userIds: [reviewer.value], groupIds: [], revision: 'v1' } }
    )
  })

  it('permits selection before installation and ignores group selection when groups are unavailable', async () => {
    api.getDetail.mockReturnValue(of(assignedDetail()))
    api.roleSharing.mockReturnValue(of({ canManage: true, canUseGroups: false, rows: {} }))
    const app = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await app.load()
    app.selectRecipients(roleKey, 'users', [reviewer])
    app.selectRecipients(roleKey, 'groups', [group])
    await app.initialize()
    expect(api.initialize).toHaveBeenCalledWith(expect.objectContaining({ installationScope: 'organization' }), {
      [roleKey]: { userIds: [reviewer.value], groupIds: [], revision: null }
    })
  })

  it('does not overwrite grants on a failed read, a read-only response or a late reply', async () => {
    const { sharing } = setupSharing()
    api.roleSharing.mockReturnValueOnce(throwError(() => new Error('Read failed')))
    const app = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await app.load()
    expect(app.sharingError()).toContain('Read failed')
    await app.initialize()
    expect(api.initialize).not.toHaveBeenCalled()
    const outdated = new Subject<typeof sharing>()
    api.roleSharing.mockReturnValueOnce(outdated).mockReturnValueOnce(of({ ...sharing, canManage: false }))
    const loading = app.load()
    await Promise.resolve()
    await app.load()
    outdated.next(sharing)
    await loading
    app.selectRecipients(roleKey, 'users', [])
    expect(app.assistantRoles()[0].recipients.users).toEqual([reviewer])
    await app.initialize()
    expect(api.initialize).toHaveBeenCalledWith(expect.objectContaining({ installationScope: 'organization' }))
  })

  it('presents editable recipients for a ready inline application and never provisions on its own', async () => {
    setupSharing()
    await TestBed.configureTestingModule({
      imports: [ApplicationSetupInlineComponent],
      providers: [
        { provide: APPLICATION_SETUP_CONTEXT, useValue: { pluginName: 'fixture', appName: 'app', close: jest.fn() } },
        { provide: Dialog, useValue: {} },
        { provide: XpertToolsetService, useValue: {} }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(ApplicationSetupInlineComponent)
    fixture.detectChanges()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelectorAll('xp-app-role-recipients')).toHaveLength(2)
    expect(fixture.nativeElement.textContent).toContain('Reviewer')
    expect(api.roleSharingCandidates).not.toHaveBeenCalled()
    expect(api.initialize).not.toHaveBeenCalled()
    api.roleSharingCandidates.mockReturnValue(of({ items: [group], total: 1 }))
    const picker: HTMLInputElement = fixture.nativeElement.querySelector(
      'xp-app-role-recipients[target="groups"] input'
    )
    picker.focus()
    await fixture.whenStable()
    fixture.detectChanges()
    await fixture.whenStable()
    expect(api.roleSharingCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ installationScope: 'organization' }),
      'groups',
      '',
      0
    )
    const choice = TestBed.inject(OverlayContainer).getContainerElement().querySelector<HTMLElement>('[role="option"]')
    expect(choice?.textContent).toContain(group.label)
    choice?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    choice?.click()
    picker.blur()
    fixture.detectChanges()
    expect(fixture.componentInstance.assistantRoles()[0].recipients.groups).toEqual([])
    fixture.nativeElement.querySelector('footer button').click()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(api.initialize).toHaveBeenCalledWith(expect.objectContaining({ installationScope: 'organization' }), {
      [roleKey]: { userIds: [reviewer.value], groupIds: [], revision: 'v1' }
    })
    expect(flowService.begin).not.toHaveBeenCalled()
  })

  it('refreshes an outdated share revision after a rejected save and does not retry', async () => {
    setupSharing()
    const app = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await app.load()
    app.selectRecipients(roleKey, 'users', [])
    api.initialize.mockReturnValueOnce(throwError(() => new Error('Revision changed')))
    await app.initialize()
    expect(api.initialize).toHaveBeenCalledTimes(1)
    expect(app.setupError()).toContain('Revision changed')
    expect(app.assistantRoles()[0].recipients.users).toEqual([reviewer])
    expect(toastr.success).not.toHaveBeenCalled()
  })

  it('reconfigures a ready installation without provisioning and reloads the new assignment identity', async () => {
    const input = assignedDetail()
    input.status.status = 'ready'
    input.preflight.canInitialize = false
    input.roleAssignments!['assistant:primary'].appointmentId = 'old'
    api.getDetail.mockReturnValue(of(input))
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    component.selectResponsibility('assistant:primary', '')
    const cleared = { 'assistant:primary': { roleKey: null, appointmentId: null } }
    api.getDetail.mockReturnValue(of({ ...input, roleAssignments: cleared }))
    await component.initialize()
    expect(api.initialize).toHaveBeenCalledWith({
      pluginName: 'fixture',
      appName: 'app',
      installationScope: 'organization',
      operationId: expect.any(String),
      roleAssignments: { 'assistant:primary': { roleKey: null, appointmentId: 'old' } }
    })
    expect(component.roleSelections()).toEqual(cleared)
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('allows clearing a revoked responsibility without granting an unavailable replacement', async () => {
    const input = assignedDetail()
    input.status.status = 'ready'
    input.roleChoices = { 'assistant:primary': [] }
    api.getDetail.mockReturnValue(of(input))
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    expect(component.canReconfigure()).toBe(false)
    component.selectResponsibility('assistant:primary', '')
    expect(component.canReconfigure()).toBe(true)
    await component.closeSetup()
    expect(component.assistantRoles()[0].roleKey).toBe('reviewer')
  })

  it('uses the existing initializer and returns to the remaining applications after success', async () => {
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    await component.initialize()
    expect(api.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginName: 'fixture',
        appName: 'app',
        installationScope: 'organization',
        operationId: expect.any(String)
      })
    )
    expect(router.navigate).toHaveBeenLastCalledWith(['/onboarding/apps'])
    expect(component.status()).toBe('ready')
  })

  it('retains the setup and original failure for correction and retry', async () => {
    api.initialize.mockReturnValue(throwError(() => new Error('Model no longer available')))
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    await component.initialize()
    expect(toastr.error).toHaveBeenCalledWith('Model no longer available')
    expect(router.navigate).not.toHaveBeenCalled()
    expect(component.initializing()).toBe(false)
    expect(component.setupOpen()).toBe(true)
  })

  it('returns to Bosi after initializing an application while preserving runtime isolation', async () => {
    TestBed.inject(ActivatedRoute).snapshot.queryParamMap = convertToParamMap({
      plugin: 'fixture',
      setup: '1',
      returnTo: 'bosi',
      workspaceDataScope: 'user'
    })
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    await component.initialize()
    expect(api.initialize).toHaveBeenCalledWith(expect.objectContaining({ installationScope: 'organization' }))
    expect(router.navigate).toHaveBeenLastCalledWith(['/chat/bosi'], {
      queryParams: { onboarding: 'bosi', workspaceDataScope: 'user' }
    })
    expect(component.backRoute).toBe('/chat/bosi')
    expect(component.primaryActionLabel()).toBe('XP.Chat.Bosi.BackToSetup')
  })

  it('automatically initializes once after plugin installation when defaults satisfy all requirements', async () => {
    const flow = {
      pluginName: 'fixture',
      appName: 'app',
      phase: 'configuring',
      operationId: 'a273a40a-b589-4a50-bb36-a6aeb2cc573d'
    }
    flowService.get.mockReturnValue(flow)
    TestBed.inject(ActivatedRoute).snapshot.queryParamMap = convertToParamMap({
      plugin: 'fixture',
      setup: '1',
      flow: flow.operationId
    })
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    expect(api.initialize).toHaveBeenCalledTimes(1)
    expect(api.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ operationId: flow.operationId, installationScope: 'organization' })
    )
    expect(flowService.complete).toHaveBeenCalledWith(flow)
  })

  it('keeps required configuration open instead of submitting incomplete application settings', async () => {
    const flow = {
      pluginName: 'fixture',
      appName: 'app',
      phase: 'configuring',
      operationId: 'a273a40a-b589-4a50-bb36-a6aeb2cc573d'
    }
    flowService.get.mockReturnValue(flow)
    TestBed.inject(ActivatedRoute).snapshot.queryParamMap = convertToParamMap({
      plugin: 'fixture',
      setup: '1',
      flow: flow.operationId
    })
    const configured = structuredClone(detail)
    configured.preflight.canInitialize = false
    configured.preflight.reason = 'toolset_configuration_required'
    api.getDetail.mockReturnValue(of(configured))
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    expect(api.initialize).not.toHaveBeenCalled()
    expect(component.setupOpen()).toBe(true)
  })

  it('observes a running initialization after refresh without replaying it', async () => {
    jest.useFakeTimers()
    try {
      const flow = {
        pluginName: 'fixture',
        appName: 'app',
        phase: 'initializing',
        operationId: 'a273a40a-b589-4a50-bb36-a6aeb2cc573d'
      }
      flowService.get.mockReturnValue(flow)
      TestBed.inject(ActivatedRoute).snapshot.queryParamMap = convertToParamMap({
        plugin: 'fixture',
        setup: '1',
        flow: flow.operationId
      })
      const running = structuredClone(detail)
      running.status.status = 'initializing'
      api.getDetail.mockReturnValue(of(running))
      const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
      await component.load()
      expect(api.initialize).not.toHaveBeenCalled()
      const ready = structuredClone(detail)
      ready.status.status = 'ready'
      api.getDetail.mockReturnValue(of(ready))
      await jest.advanceTimersByTimeAsync(2000)
      expect(flowService.complete).toHaveBeenCalledWith(flow)
      expect(router.navigate).toHaveBeenLastCalledWith(['/onboarding/apps'])
      expect(api.initialize).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it('permits explicit recovery with the same operation after an interrupted initialization', async () => {
    jest.useFakeTimers()
    try {
      const flow = {
        pluginName: 'fixture',
        appName: 'app',
        phase: 'initializing',
        operationId: 'a273a40a-b589-4a50-bb36-a6aeb2cc573d'
      }
      flowService.get.mockReturnValue(flow)
      TestBed.inject(ActivatedRoute).snapshot.queryParamMap = convertToParamMap({
        plugin: 'fixture',
        setup: '1',
        flow: flow.operationId
      })
      const running = structuredClone(detail)
      running.status.status = 'initializing'
      api.getDetail.mockReturnValue(of(running))
      const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
      await component.load()
      expect(component.canSubmit()).toBe(true)
      expect(api.initialize).not.toHaveBeenCalled()
      await component.initialize()
      expect(api.initialize).toHaveBeenCalledTimes(1)
      expect(api.initialize).toHaveBeenCalledWith(expect.objectContaining({ operationId: flow.operationId }))
    } finally {
      jest.useRealTimers()
    }
  })

  it('does not accept an arbitrary return URL', () => {
    TestBed.inject(ActivatedRoute).snapshot.queryParamMap = convertToParamMap({ returnTo: 'https://example.test' })
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    expect(component.backRoute).toBe('/onboarding/apps')
    expect(component.backQueryParams).toEqual({})
  })

  it('uses dialog identity and returns its result without leaving either guide', async () => {
    const close = jest.fn()
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: {
        snapshot: {
          data: {},
          queryParamMap: convertToParamMap({}),
          paramMap: convertToParamMap({})
        }
      }
    })
    TestBed.configureTestingModule({
      providers: [
        {
          provide: APPLICATION_SETUP_CONTEXT,
          useValue: {
            pluginName: 'fixture',
            appName: 'app',
            close
          }
        }
      ]
    })
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    expect(api.getDetail).toHaveBeenCalledWith('fixture', 'app', 'organization')
    expect(api.initialize).not.toHaveBeenCalled()
    await component.initialize()
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ status: 'ready' }))
    expect(close).toHaveBeenCalledTimes(1)
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('closes configuration without changing the parent guide URL or submitting', async () => {
    const close = jest.fn()
    TestBed.configureTestingModule({
      providers: [
        {
          provide: APPLICATION_SETUP_CONTEXT,
          useValue: {
            pluginName: 'fixture',
            appName: 'app',
            close
          }
        }
      ]
    })
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    await component.closeSetup()
    expect(close).toHaveBeenCalledWith(undefined)
    expect(api.initialize).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('mounts the shared dialog and submits its existing form without routing', async () => {
    const close = jest.fn()
    await TestBed.configureTestingModule({
      imports: [ApplicationSetupDialogComponent],
      providers: [
        { provide: DIALOG_DATA, useValue: { pluginName: 'fixture', appName: 'app' } },
        { provide: DialogRef, useValue: { close } },
        { provide: Dialog, useValue: {} },
        { provide: XpertToolsetService, useValue: {} }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(ApplicationSetupDialogComponent)
    fixture.detectChanges()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('h2').textContent).toContain('Example')
    expect(fixture.componentInstance.canSubmit()).toBe(true)
    expect(fixture.nativeElement.querySelector('footer button').disabled).toBe(false)
    fixture.nativeElement.querySelector('footer button').click()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(api.initialize).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ status: 'ready' }))
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('returns an in-progress result to the guide for observation instead of requiring another submit', async () => {
    const close = jest.fn()
    api.initialize.mockReturnValue(of({ appId: detail.application.id, status: 'initializing' }))
    TestBed.configureTestingModule({
      providers: [
        {
          provide: APPLICATION_SETUP_CONTEXT,
          useValue: {
            pluginName: 'fixture',
            appName: 'app',
            close
          }
        }
      ]
    })
    const component = TestBed.runInInjectionContext(() => new ApplicationDetailComponent())
    await component.load()
    await component.initialize()
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ status: 'initializing' }))
    expect(api.initialize).toHaveBeenCalledTimes(1)
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('renders the inline shared form and persists an operation only on explicit initialization', async () => {
    const close = jest.fn()
    const flow = {
      pluginName: 'fixture',
      appName: 'app',
      phase: 'configuring',
      operationId: 'a273a40a-b589-4a50-bb36-a6aeb2cc573d'
    }
    flowService.begin.mockImplementation(() => {
      flowService.get.mockReturnValue(flow)
      return flow
    })
    await TestBed.configureTestingModule({
      imports: [ApplicationSetupInlineComponent],
      providers: [
        { provide: APPLICATION_SETUP_CONTEXT, useValue: { pluginName: 'fixture', appName: 'app', close } },
        { provide: Dialog, useValue: {} },
        { provide: XpertToolsetService, useValue: {} }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(ApplicationSetupInlineComponent)
    fixture.detectChanges()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('xp-application-setup-form')).not.toBeNull()
    expect(fixture.nativeElement.querySelectorAll('footer button')).toHaveLength(1)
    expect(api.initialize).not.toHaveBeenCalled()
    expect(flowService.begin).not.toHaveBeenCalled()
    expect(fixture.componentInstance.canSubmit()).toBe(true)
    expect(fixture.nativeElement.querySelector('footer button').disabled).toBe(false)
    fixture.nativeElement.querySelector('footer button').click()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    expect(api.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginName: 'fixture',
        appName: 'app',
        installationScope: 'organization',
        operationId: flow.operationId
      })
    )
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ status: 'ready' }))
    expect(fixture.nativeElement.querySelector('xp-application-setup-form')).toBeNull()
    expect(router.navigate).not.toHaveBeenCalled()
  })
})
