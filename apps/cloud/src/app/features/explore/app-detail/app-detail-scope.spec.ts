import { SetupApplicationFlowService } from '@cloud/app/@core/services/setup-application-flow.service'
import { NO_ERRORS_SCHEMA, Pipe, PipeTransform, getDebugNode, signal } from '@angular/core'
import { DIALOG_DEFAULT_OPTIONS } from '@angular/cdk/dialog'
import { OverlayContainer } from '@angular/cdk/overlay'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router'
import { TranslateService } from '@ngx-translate/core'
import {
  AiModelTypeEnum,
  AnalyticsBinding,
  OrganizationApplicationSetupForm,
  PluginApplicationDetail
} from '@xpert-ai/contracts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { of, Subject, throwError } from 'rxjs'

const mockToastr = { error: jest.fn(), success: jest.fn() }

jest.mock('@cloud/app/@core', () => ({
  PluginApplicationService: class PluginApplicationService {},
  injectToastr: () => mockToastr,
  getErrorMessage: (error: Error) => error.message
}))
jest.mock('@cloud/app/@core/state', () => ({
  injectPluginAPI: () => ({ getPluginComponents: () => of({ items: [] }) })
}))
jest.mock('@cloud/app/@shared/avatar', () => ({ IconComponent: class IconComponent {} }))
jest.mock('@cloud/app/@shared/copilot/copilot-model-select/select.component', () => ({
  CopilotModelSelectComponent: class CopilotModelSelectComponent {}
}))
jest.mock('@xpert-ai/headless-ui', () => ({
  XpI18nPipe: class XpI18nPipe {},
  XpDialogActionGroupDirective: class XpDialogActionGroupDirective {},
  ZardAccordionImports: [],
  ZardAlertDialogService: class ZardAlertDialogService {},
  ZardButtonComponent: class ZardButtonComponent {},
  ZardBadgeComponent: class ZardBadgeComponent {},
  ZardFormImports: [],
  ZardIconComponent: class ZardIconComponent {},
  ZardInputDirective: class ZardInputDirective {},
  ZardSelectImports: [],
  ZardTagSelectComponent: class ZardTagSelectComponent {},
  XpDialogFrameImports: []
}))
jest.mock('../../setting/plugins/marketplace/marketplace-mcp-provider.component', () => ({
  PluginMarketplaceMcpProviderComponent: class PluginMarketplaceMcpProviderComponent {}
}))
jest.mock('@cloud/app/@shared/applications/app-toolsets.component', () => ({
  ApplicationToolsetsComponent: class ApplicationToolsetsComponent {}
}))
jest.mock('@cloud/app/@core/services/application-scope.service', () => ({
  ApplicationScopeService: class ApplicationScopeService {}
}))
jest.mock('@cloud/app/@shared/applications/app-model-setup.component', () => ({
  AppModelSetupComponent: class AppModelSetupComponent {}
}))
jest.mock('../explore-scope.component', () => ({ ExploreScopeComponent: class ExploreScopeComponent {} }))

import { PluginApplicationService } from '@cloud/app/@core'
import { ZardAlertDialogService } from '@xpert-ai/headless-ui'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { ApplicationDetailComponent } from './app-detail.component'
import { ApplicationSetupFormComponent } from '@cloud/app/@shared/applications/app-setup-form.component'
import { AppOrganizationSettingsComponent } from '@cloud/app/@shared/applications/app-organization-settings.component'

@Pipe({ name: 'translate', standalone: true })
class TestTranslatePipe implements PipeTransform {
  transform(value: string) {
    return value
  }
}

@Pipe({ name: 'i18n', standalone: true })
class TestI18nPipe implements PipeTransform {
  transform(value: unknown) {
    return typeof value === 'string' ? value : ''
  }
}

const tenantDetail: PluginApplicationDetail = {
  application: {
    id: 'plugin:app',
    pluginName: 'plugin',
    appName: 'app',
    scope: 'organization',
    assistantTemplateKey: 'assistant',
    config: {
      scope: 'organization',
      assistantTemplateKey: 'assistant',
      workspace: { mode: 'dedicated', name: 'App', sharing: 'organization' }
    }
  },
  status: { appId: 'plugin:app', status: 'not_installed' },
  preflight: {
    supported: true,
    scope: 'organization',
    canInitialize: false,
    reason: 'organization_scope_required',
    primaryModels: [],
    embeddingModels: [],
    visionModels: [],
    primaryModelAvailable: false,
    modelRequirements: {}
  }
}
const organizationDetail: PluginApplicationDetail = {
  ...tenantDetail,
  preflight: { ...tenantDetail.preflight, canInitialize: true, reason: undefined, primaryModelAvailable: true }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('ApplicationDetail scope transitions', () => {
  const scope = { key: signal('tenant'), organizationName: signal('Test organization'), choose: jest.fn() }
  const applications = {
    getDetail: jest.fn(),
    initialize: jest.fn(),
    discardConfiguration: jest.fn(),
    completeOrganizationSettings: jest.fn(),
    organizationSettings: jest.fn()
  }
  const router = { navigate: jest.fn().mockResolvedValue(true) }
  const settingsDetail: PluginApplicationDetail = {
    ...organizationDetail,
    application: {
      ...organizationDetail.application,
      config: {
        ...organizationDetail.application.config,
        organizationSetup: [{ kind: 'members', key: 'reviewers', label: { en_US: 'Reviewers' } }]
      }
    }
  }

  beforeEach(async () => {
    jest.clearAllMocks()
    scope.key.set('tenant')
    applications.getDetail.mockReturnValue(of(tenantDetail))
    await TestBed.configureTestingModule({
      imports: [ApplicationDetailComponent],
      providers: [
        { provide: SetupApplicationFlowService, useValue: { get: () => null } },
        { provide: ApplicationScopeService, useValue: scope },
        { provide: PluginApplicationService, useValue: applications },
        { provide: Router, useValue: router },
        { provide: TranslateService, useValue: { instant: (key: string) => key } },
        { provide: ZardAlertDialogService, useValue: {} },
        { provide: DIALOG_DEFAULT_OPTIONS, useValue: { autoFocus: false } },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              queryParamMap: convertToParamMap({ plugin: 'plugin' }),
              paramMap: convertToParamMap({ appName: 'app' })
            }
          }
        }
      ]
    })
      .overrideComponent(ApplicationDetailComponent, { set: { imports: [], template: '' } })
      .compileComponents()
  })

  async function create() {
    const fixture = TestBed.createComponent(ApplicationDetailComponent)
    fixture.detectChanges()
    await settle()
    return fixture
  }

  const primaryDetail: PluginApplicationDetail = {
    ...organizationDetail,
    preflight: {
      ...organizationDetail.preflight,
      modelRequirements: { primary: true },
      primaryModels: ['first', 'default', 'selected'].map((name) => ({
        id: `provider/${name}`,
        copilotId: 'provider',
        model: name,
        label: name,
        modelType: AiModelTypeEnum.LLM
      })),
      defaultPrimaryModelId: 'provider/default'
    }
  }

  it('prefills only an eligible primary default and submits the selected App model', async () => {
    applications.getDetail.mockReturnValue(of(primaryDetail))
    const component = (await create()).componentInstance
    expect(component.primaryModelId()).toBe('provider/default')
    component.primaryModel.set({ copilotId: 'provider', model: 'selected', modelType: AiModelTypeEnum.LLM })
    applications.initialize.mockReturnValue(of({ appId: 'plugin:app', status: 'initializing' }))
    await component.initialize()
    expect(applications.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ primaryModelId: 'provider/selected' })
    )
  })

  it.each([undefined, 'provider/unavailable'])(
    'requires primary selection when the default is %s',
    async (defaultPrimaryModelId) => {
      applications.getDetail.mockReturnValue(
        of({
          ...primaryDetail,
          preflight: { ...primaryDetail.preflight, defaultPrimaryModelId }
        })
      )
      const fixture = await create()
      const component = fixture.componentInstance
      expect(component.primaryModel()).toBeNull()
      expect(component.canSubmit()).toBe(false)
      component.primaryModel.set({ copilotId: 'provider', model: 'unavailable', modelType: AiModelTypeEnum.LLM })
      expect(component.canSubmit()).toBe(false)
      await component.initialize()
      expect(applications.initialize).not.toHaveBeenCalled()
      component.primaryModel.set({ copilotId: 'provider', model: 'selected', modelType: AiModelTypeEnum.LLM })
      expect(component.canSubmit()).toBe(true)
      applications.getDetail.mockReturnValue(of(tenantDetail))
      scope.key.set('other-organization')
      fixture.detectChanges()
      await settle()
      expect(component.primaryModel()).toBeNull()
    }
  )

  it('preserves the original initialization error and setup when recovery refresh fails', async () => {
    applications.getDetail.mockReturnValueOnce(of(primaryDetail))
    const component = (await create()).componentInstance
    component.primaryModel.set({ copilotId: 'provider', model: 'selected', modelType: AiModelTypeEnum.LLM })
    component.setupOpen.set(true)
    applications.initialize.mockReturnValue(throwError(() => new Error('Select a primary model')))
    const refresh = new Subject<PluginApplicationDetail>()
    applications.getDetail.mockReturnValue(refresh)

    const initialization = component.initialize()
    await settle()
    expect(component.loading()).toBe(true)
    expect(component.canSubmit()).toBe(false)
    await component.initialize()
    expect(applications.initialize).toHaveBeenCalledTimes(1)
    refresh.error(new Error('The API instance is not ready'))
    await initialization

    expect(mockToastr.error.mock.calls).toEqual([['Select a primary model']])
    expect(component.detail()).toEqual(primaryDetail)
    expect(component.primaryModelId()).toBe('provider/selected')
    expect(component.setupOpen()).toBe(true)
    expect(component.initializing()).toBe(false)
    expect(component.loading()).toBe(false)
    expect(component.canSubmit()).toBe(true)
  })

  it('refreshes failed initialization status without replacing a still-eligible selection', async () => {
    applications.getDetail.mockReturnValueOnce(of(primaryDetail))
    const component = (await create()).componentInstance
    component.primaryModel.set({ copilotId: 'provider', model: 'selected', modelType: AiModelTypeEnum.LLM })
    applications.initialize.mockReturnValue(throwError(() => new Error('Template import failed')))
    applications.getDetail.mockReturnValue(
      of({ ...primaryDetail, status: { ...primaryDetail.status, status: 'failed' } })
    )
    await component.initialize()
    expect(component.status()).toBe('failed')
    expect(component.primaryModelId()).toBe('provider/selected')
    expect(component.initializing()).toBe(false)
    expect(mockToastr.error.mock.calls).toEqual([['Template import failed']])
  })

  it('reuses the operation for an unchanged retry and shows a ready handoff without sending a business request', async () => {
    applications.getDetail.mockReturnValue(of(primaryDetail))
    const component = (await create()).componentInstance
    applications.initialize
      .mockReturnValueOnce(throwError(() => new Error('Temporary outage')))
      .mockReturnValueOnce(of({ appId: 'plugin:app', status: 'ready', assistantSlug: 'generic-assistant' }))
    await component.initialize()
    await component.initialize()
    expect(applications.initialize.mock.calls[0][0].operationId).toBe(
      applications.initialize.mock.calls[1][0].operationId
    )
    expect(component.isReady()).toBe(true)
    expect(router.navigate).not.toHaveBeenCalled()
    component.openApplication()
    expect(router.navigate).toHaveBeenCalledWith(['/chat/x', 'generic-assistant', 'c'])
  })

  it('still reports a detail request failure outside initialization recovery', async () => {
    const component = (await create()).componentInstance
    applications.getDetail.mockReturnValue(throwError(() => new Error('Details unavailable')))
    await component.load()
    expect(component.detail()).toBeNull()
    expect(mockToastr.error.mock.calls).toEqual([['Details unavailable']])
  })

  it('requires organization settings before initialization and clears them on an organization switch', async () => {
    applications.getDetail.mockReturnValue(of(settingsDetail))
    applications.initialize.mockReturnValue(of({ appId: 'plugin:app', status: 'initializing' }))
    const fixture = await create()
    const component = fixture.componentInstance
    expect(component.canSubmit()).toBe(false)
    await component.initialize()
    expect(applications.initialize).not.toHaveBeenCalled()

    const settings = { revision: 0, members: { reviewers: ['org-user'] }, queries: {} }
    component.organizationSettings.set(settings)
    expect(component.canSubmit()).toBe(true)
    await component.initialize()
    expect(applications.initialize).toHaveBeenCalledWith(expect.objectContaining({ organizationSettings: settings }))

    scope.key.set('other-organization')
    fixture.detectChanges()
    await settle()
    expect(component.organizationSettings()).toBeNull()
    expect(component.canSubmit()).toBe(false)
  })

  it('saves an existing installation at its current revision and reloads its recovered status', async () => {
    const status = { ...settingsDetail.status, xpertId: 'existing-assistant' }
    applications.getDetail.mockReturnValueOnce(of({ ...settingsDetail, status: { ...status, status: 'degraded' } }))
    const component = (await create()).componentInstance
    expect(component.status()).toBe('degraded')
    component.setupOpen.set(true)
    component.settingsOnly.set(true)
    const settings = { revision: 3, members: { reviewers: ['org-user'] }, queries: {} }
    component.organizationSettings.set(settings)
    applications.completeOrganizationSettings.mockReturnValue(of({ revision: 4 }))
    applications.getDetail.mockReturnValue(of({ ...settingsDetail, status: { ...status, status: 'ready' } }))

    await component.completeOrganizationSettings()
    expect(applications.completeOrganizationSettings).toHaveBeenCalledWith(
      { pluginName: 'plugin', appName: 'app', installationScope: 'organization' },
      settings
    )
    expect(applications.initialize).not.toHaveBeenCalled()
    expect(component.status()).toBe('ready')
    expect(component.detail()?.status.xpertId).toBe(status.xpertId)
    expect(component.setupOpen()).toBe(false)
  })

  it('requires a speech selection, submits its authorized ID, and clears it on an organization switch', async () => {
    const speechDetail: PluginApplicationDetail = {
      ...organizationDetail,
      preflight: {
        ...organizationDetail.preflight,
        modelRequirements: { speechToText: true },
        speechToTextModels: [
          {
            id: 'provider/speech%2Fmodel',
            copilotId: 'provider',
            model: 'speech/model',
            label: 'Speech',
            modelType: AiModelTypeEnum.SPEECH2TEXT
          }
        ]
      }
    }
    applications.getDetail.mockReturnValue(of(speechDetail))
    const fixture = await create()
    const component = fixture.componentInstance
    expect(component.speechToTextModelId()).toBe('provider/speech%2Fmodel')
    component.speechToTextModel.set(null)
    expect(component.canSubmit()).toBe(false)
    await component.initialize()
    expect(applications.initialize).not.toHaveBeenCalled()
    component.speechToTextModel.set({
      copilotId: 'provider',
      model: 'speech/model',
      modelType: AiModelTypeEnum.SPEECH2TEXT
    })
    expect(component.canSubmit()).toBe(true)
    applications.initialize.mockReturnValue(of({ appId: 'plugin:app', status: 'initializing' }))
    await component.initialize()
    expect(applications.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ speechToTextModelId: 'provider/speech%2Fmodel' })
    )
    applications.getDetail.mockReturnValue(
      of({
        ...speechDetail,
        preflight: {
          ...speechDetail.preflight,
          canInitialize: false,
          speechToTextModels: [],
          reason: 'speech_to_text_model_required'
        }
      })
    )
    scope.key.set('other-organization')
    fixture.detectChanges()
    await settle()
    expect(component.speechToTextModel()).toBeNull()
    expect(component.canSubmit()).toBe(false)
    expect(component.preflightMessage()).toBe('XP.Explore.Application.Preflight.SpeechToTextModelRequired')
  })

  it('prefers personal installation and clears setup selections when the target changes', async () => {
    const personal: PluginApplicationDetail = {
      ...organizationDetail,
      application: {
        ...organizationDetail.application,
        scope: 'personal',
        config: { ...organizationDetail.application.config, scope: ['organization', 'personal'] }
      },
      status: { appId: 'plugin:app', status: 'not_installed', installationScope: 'personal' }
    }
    applications.getDetail.mockImplementation((_plugin, _app, selected) =>
      of({ ...personal, application: { ...personal.application, scope: selected ?? 'organization' } })
    )
    const fixture = await create()
    fixture.detectChanges()
    await settle()
    expect(fixture.componentInstance.application()?.scope).toBe('personal')
    expect(fixture.componentInstance.applicationInput().installationScope).toBe('personal')
    fixture.componentInstance.toolsetSelections.set([{ key: 'tools', toolsetId: 'personal-tools' }])
    fixture.componentInstance.selectInstallationScope('organization')
    fixture.detectChanges()
    await settle()
    expect(fixture.componentInstance.application()?.scope).toBe('organization')
    expect(fixture.componentInstance.toolsetSelections()).toEqual([])
    expect(applications.getDetail).toHaveBeenLastCalledWith('plugin', 'app', 'organization')
  })

  it('keeps tenant browsing unchanged when organization selection is cancelled', async () => {
    const fixture = await create()
    scope.choose.mockResolvedValue(false)
    void fixture.componentInstance.primaryAction()
    await settle()
    expect(scope.choose).toHaveBeenCalledWith(true)
    expect(fixture.componentInstance.setupOpen()).toBe(false)
    expect(applications.initialize).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
  })

  it('continues setup after loading the selected organization without initializing anything', async () => {
    const fixture = await create()
    applications.getDetail.mockReturnValue(of(organizationDetail))
    scope.choose.mockImplementation(async () => {
      scope.key.set('organization')
      return true
    })
    void fixture.componentInstance.primaryAction()
    await settle()
    fixture.detectChanges()
    await settle()
    expect(fixture.componentInstance.detail()).toEqual(organizationDetail)
    expect(fixture.componentInstance.setupOpen()).toBe(true)
    expect(applications.initialize).not.toHaveBeenCalled()
  })

  it('ignores an old scope detail response after switching scope', async () => {
    const oldResponse = new Subject<PluginApplicationDetail>()
    applications.getDetail.mockReturnValueOnce(oldResponse).mockReturnValue(of(organizationDetail))
    const fixture = await create()
    scope.key.set('organization')
    fixture.detectChanges()
    await settle()
    oldResponse.next(tenantDetail)
    await settle()
    expect(fixture.componentInstance.detail()).toEqual(organizationDetail)
  })

  it('ignores an old toolset refresh after switching scope', async () => {
    const fixture = await create()
    const oldResponse = new Subject<PluginApplicationDetail>()
    applications.getDetail.mockReturnValueOnce(oldResponse).mockReturnValue(of(organizationDetail))
    void fixture.componentInstance.refreshToolsets()
    scope.key.set('organization')
    fixture.detectChanges()
    await settle()
    oldResponse.next(tenantDetail)
    await settle()
    expect(fixture.componentInstance.detail()).toEqual(organizationDetail)
    expect(fixture.componentInstance.refreshingToolsets()).toBe(false)
  })

  describe('mounted organization setup during recovery', () => {
    const binding: AnalyticsBinding = {
      id: 'query',
      source: { kind: 'definition', definitionId: 'source', versionId: 'v1' },
      providerId: 'analytics',
      operation: 'query',
      contractVersion: 1,
      payload: { query: 'saved' },
      parameters: [],
      output: {
        datasetId: 'result',
        grain: [],
        fields: [
          {
            id: 'total',
            sourceField: 'total',
            label: 'Total',
            logicalType: 'float64',
            nullable: false,
            role: 'measure'
          }
        ]
      }
    }
    const setupForm: OrganizationApplicationSetupForm = {
      settings: {
        revision: 2,
        members: { reviewers: ['saved-user'] },
        approvals: { approval: { userIds: ['saved-user'] } },
        queries: { report: binding }
      },
      users: ['saved-user', 'draft-user'].map((id) => ({ id, label: id })),
      sources: [
        {
          source: binding.source,
          name: 'Source',
          providers: [
            { provide: SetupApplicationFlowService, useValue: { get: () => null } },
            { id: 'analytics', name: 'Analytics', sourceKinds: ['definition'], operations: [] }
          ]
        }
      ]
    }
    const setupDetail: PluginApplicationDetail = {
      ...primaryDetail,
      status: { ...primaryDetail.status, initializationAccess: 'allowed' },
      application: {
        ...primaryDetail.application,
        config: {
          ...primaryDetail.application.config,
          organizationSetup: [
            { kind: 'members', key: 'reviewers', label: { en_US: 'Reviewers' } },
            { kind: 'approvers', key: 'approval', label: { en_US: 'Approvers' }, projectRoles: [] },
            { kind: 'analytics', key: 'report', label: { en_US: 'Report' }, providerId: 'analytics' }
          ]
        }
      }
    }

    beforeEach(async () => {
      await TestBed.overrideComponent(ApplicationDetailComponent, {
        set: {
          imports: [ApplicationSetupFormComponent, TestTranslatePipe, TestI18nPipe],
          schemas: [NO_ERRORS_SCHEMA],
          template: readFileSync(join(__dirname, 'app-detail.component.html'), 'utf8')
        }
      })
        .overrideComponent(ApplicationSetupFormComponent, {
          set: {
            imports: [AppOrganizationSettingsComponent, TestTranslatePipe, TestI18nPipe],
            schemas: [NO_ERRORS_SCHEMA]
          }
        })
        .overrideComponent(AppOrganizationSettingsComponent, {
          set: { imports: [], template: '' }
        })
        .compileComponents()
      applications.getDetail.mockReturnValue(of(setupDetail))
      applications.organizationSettings.mockReturnValue(of(setupForm))
    })

    function mountedSettings() {
      const element = TestBed.inject(OverlayContainer)
        .getContainerElement()
        .querySelector('xp-app-organization-settings')
      return element ? getDebugNode(element)?.injector.get(AppOrganizationSettingsComponent) : null
    }

    async function createSetup() {
      const fixture = await create()
      fixture.componentInstance.setupOpen.set(true)
      fixture.detectChanges()
      await settle()
      fixture.detectChanges()
      const child = mountedSettings()!
      expect(child).toBeTruthy()
      child.selectMembers('reviewers', ['draft-user'])
      child.selectApproval('approval', ['user:draft-user'])
      child.editQuery('report', JSON.stringify({ ...binding, payload: { query: 'unsaved draft' } }))
      fixture.componentInstance.primaryModel.set({
        copilotId: 'provider',
        model: 'selected',
        modelType: AiModelTypeEnum.LLM
      })
      fixture.detectChanges()
      return { fixture, child }
    }

    it.each(['success', 'failure'])(
      'retains the mounted draft when the recovery request ends in %s',
      async (outcome) => {
        const { fixture, child } = await createSetup()
        const component = fixture.componentInstance
        const draft = component.organizationSettings()
        expect(draft).toMatchObject({
          members: { reviewers: ['draft-user'] },
          queries: { report: { payload: { query: 'unsaved draft' } } }
        })
        const refresh = new Subject<PluginApplicationDetail>()
        applications.initialize.mockReturnValue(throwError(() => new Error('Template import failed')))
        applications.getDetail.mockReturnValue(refresh)

        const initialization = component.initialize()
        await settle()
        fixture.detectChanges()
        expect(component.loading()).toBe(true)
        expect(component.canSubmit()).toBe(false)
        expect(mountedSettings()).toBe(child)
        await component.initialize()
        expect(applications.initialize).toHaveBeenCalledTimes(1)

        if (outcome === 'success') refresh.next({ ...setupDetail, status: { ...setupDetail.status, status: 'failed' } })
        else refresh.error(new Error('The API instance is not ready'))
        await initialization
        fixture.detectChanges()
        await settle()

        expect(mountedSettings()).toBe(child)
        expect(applications.organizationSettings).toHaveBeenCalledTimes(1)
        expect(component.organizationSettings()).toEqual(draft)
        expect(child.members()).toEqual({ reviewers: ['draft-user'] })
        expect(child.approvals().approval.userIds).toEqual(['draft-user'])
        expect(child.definitions().report).toContain('unsaved draft')
        expect(component.primaryModelId()).toBe('provider/selected')
        expect(component.canSubmit()).toBe(true)
        expect(mockToastr.error.mock.calls).toEqual([['Template import failed']])
      }
    )

    it('clears the mounted draft when the organization changes during recovery', async () => {
      const { fixture } = await createSetup()
      const refresh = new Subject<PluginApplicationDetail>()
      const nextScope = new Subject<PluginApplicationDetail>()
      applications.initialize.mockReturnValue(throwError(() => new Error('Template import failed')))
      applications.getDetail.mockReturnValueOnce(refresh).mockReturnValue(nextScope)
      const initialization = fixture.componentInstance.initialize()
      await settle()
      fixture.detectChanges()

      scope.key.set('other-organization')
      fixture.detectChanges()
      expect(fixture.componentInstance.detail()).toBeNull()
      expect(fixture.componentInstance.organizationSettings()).toBeNull()
      expect(mountedSettings()).toBeNull()
      refresh.next(setupDetail)
      await initialization
      nextScope.next(organizationDetail)
      await settle()
      fixture.detectChanges()
      expect(fixture.componentInstance.detail()).toEqual(organizationDetail)
      expect(fixture.componentInstance.setupOpen()).toBe(false)
      expect(fixture.componentInstance.organizationSettings()).toBeNull()
    })
  })
})
