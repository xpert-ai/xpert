import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Dialog } from '@angular/cdk/dialog'
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { TranslateModule } from '@ngx-translate/core'
import { AiModelTypeEnum, PLUGIN_LEVEL, RequestScopeLevel, RolesEnum } from '@xpert-ai/contracts'
import { of } from 'rxjs'
import { CopilotServerService, CopilotProviderService, ToastrService } from '../../@core'
import { PluginAPIService, Store } from '../../@core/state'
import { OnboardingProgressService } from '../../@core/services/onboarding-progress.service'
import { CopilotAiProviderAuthComponent } from '../../@shared/copilot/provider-authorization/authorization.component'
import { CopilotConfigFormComponent } from '../../@shared/copilot/copilot-config-form/form.component'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { OnboardingModelsComponent } from './onboarding-models.component'

describe('onboarding provider catalog and model handoff', () => {
  const provider = {
    provider: 'installed',
    label: { en_US: 'Installed Provider' },
    supported_model_types: [AiModelTypeEnum.LLM],
    plugin: { name: 'installed-provider' },
    provider_credential_schema: { credential_form_schemas: [] }
  }
  const server = {
    getDefaultModelSetup: jest.fn(),
    prepareDefaultModelSetup: jest.fn().mockReturnValue(of({ id: 'connection' })),
    refresh: jest.fn(),
    refreshAiProviders: jest.fn().mockResolvedValue([provider]),
    getAllInOrg: jest.fn()
  }
  const progress = { completeModel: jest.fn() }
  const dialog = { open: jest.fn().mockReturnValue({ closed: of(undefined) }) }
  const runtime = {
    completedRevision: signal(0),
    requiresManualRestart: signal(false),
    isApplyingInBackground: signal(false),
    lastError: signal(null),
    canRestart: signal(true)
  }
  const api = {
    getMarketplace: jest.fn().mockReturnValue(
      of({
        items: [
          {
            name: 'uninstalled-provider',
            displayName: 'Available Provider',
            category: 'model',
            level: PLUGIN_LEVEL.TENANT
          },
          { name: 'vision-tool', category: 'vlm' }
        ],
        total: 2,
        sources: [],
        updatedAt: null
      })
    )
  }
  beforeEach(async () => {
    jest.clearAllMocks()
    server.getDefaultModelSetup.mockReturnValue(of({ id: 'connection', enabled: true }))
    progress.completeModel.mockResolvedValue({ step: 'apps' })
    server.refreshAiProviders.mockResolvedValue([provider])
    server.getAllInOrg.mockReturnValue(
      of({
        items: [{ id: 'connection', name: 'Test', modelProvider: { id: 'provider-id', providerName: 'installed' } }]
      })
    )
    await TestBed.configureTestingModule({
      imports: [OnboardingModelsComponent, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: CopilotServerService, useValue: server },
        {
          provide: CopilotProviderService,
          useValue: {
            credentialValidationCapabilities: () => of({ method: 'discovery' }),
            getOneById: () => of({ id: 'provider-id', credentials: {} })
          }
        },
        { provide: OnboardingProgressService, useValue: progress },
        { provide: PluginRuntimeRestartService, useValue: runtime },
        { provide: PluginAPIService, useValue: api },
        { provide: Dialog, useValue: dialog },
        { provide: ToastrService, useValue: { error: jest.fn() } },
        {
          provide: Store,
          useValue: {
            scopeLevel$: of(RequestScopeLevel.ORGANIZATION),
            scopeLevel: RequestScopeLevel.ORGANIZATION,
            token: 'authenticated',
            user: { id: 'user', role: { name: RolesEnum.SUPER_ADMIN } },
            activeScope: { level: RequestScopeLevel.ORGANIZATION, organizationId: 'default' },
            selectActiveScope: () => of({ level: RequestScopeLevel.ORGANIZATION, organizationId: 'default' }),
            hasPermission: () => true
          }
        }
      ]
    })
      .overrideComponent(CopilotAiProviderAuthComponent, { set: { template: '', imports: [] } })
      .overrideComponent(CopilotConfigFormComponent, { set: { template: '', imports: [] } })
      .compileComponents()
  })

  async function render() {
    const fixture = TestBed.createComponent(OnboardingModelsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    return fixture
  }

  it('carries the requested application to the final onboarding step', async () => {
    const target = '/explore/apps/review?plugin=%40xpert-ai%2Freview&setup=1'
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { snapshot: { queryParamMap: convertToParamMap({ returnUrl: target }) } }
    })
    const fixture = await render()
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    jest.spyOn(fixture.componentInstance, 'blockingReason').mockReturnValue(null)
    jest.spyOn(fixture.componentInstance.form(), 'canSubmit').mockReturnValue(false)
    await fixture.componentInstance.continue()
    expect(navigate).toHaveBeenCalledWith(['/onboarding/apps'], { queryParams: { returnUrl: target } })
  })

  it('shows installed providers above installable model providers, with no plugin-management link', async () => {
    const fixture = await render()
    const root: HTMLElement = fixture.nativeElement
    const text = root.textContent
    expect(text.indexOf('Installed Provider')).toBeLessThan(text.indexOf('Available Provider'))
    expect(text).not.toContain('vision-tool')
    expect(root.querySelector('a[href*="plugins"]')).toBeNull()
    expect(fixture.componentInstance.form().showManagementLink()).toBe(false)
    expect(fixture.componentInstance.authorization().inline()).toBe(true)
    expect(root.querySelector('#provider-configuration copilot-ai-provider-auth-dialog')).not.toBeNull()
    const steps = root.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    expect(steps).toHaveLength(3)
    expect(steps[0].getAttribute('data-state')).toBe('completed')
    expect(steps[1].getAttribute('aria-selected')).toBe('true')
    expect(steps[1].textContent).toContain('XP.Onboarding.ConfigureAiModel')
    steps[2].click()
    fixture.detectChanges()
    expect(steps[1].getAttribute('aria-selected')).toBe('true')
    expect(progress.completeModel).not.toHaveBeenCalled()
    expect(root.querySelector('xp-settings-plugin button')?.textContent).toContain('XP.Plugin.Install')
  })

  it('opens tenant-level installation inside the wizard without switching organization', async () => {
    const fixture = await render()
    const install = fixture.nativeElement.querySelector('xp-settings-plugin button') as HTMLButtonElement
    expect(install.disabled).toBe(false)
    install.click()
    expect(dialog.open).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ data: expect.objectContaining({ tenantScope: true }) })
    )
    expect(TestBed.inject(Store).activeScope).toEqual({
      level: RequestScopeLevel.ORGANIZATION,
      organizationId: 'default'
    })
  })

  it('stays on the model step after configuring a provider', async () => {
    const fixture = await render()
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    await fixture.componentInstance.authorizationSaved()
    expect(server.refresh).toHaveBeenCalled()
    expect(progress.completeModel).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('keeps progress on the model step when persistence fails and supports retry with a saved model', async () => {
    const fixture = await render()
    const form = fixture.componentInstance.form()
    jest.spyOn(form, 'hasSelectedModel').mockReturnValue(true)
    jest.spyOn(form, 'canSubmit').mockImplementation((allowPristine) => !!allowPristine)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    progress.completeModel.mockRejectedValueOnce(new Error('Save failed'))
    await fixture.componentInstance.continue()
    expect(navigate).not.toHaveBeenCalled()
    expect(fixture.componentInstance.error()).toBe('Save failed')
    await fixture.componentInstance.continue()
    expect(navigate).toHaveBeenCalledWith(['/onboarding/apps'], { queryParams: undefined })
  })
  it('explains the first required action in an empty environment without showing a dead model form', async () => {
    server.refreshAiProviders.mockResolvedValue([])
    server.getAllInOrg.mockReturnValue(of({ items: [] }))
    const fixture = await render()
    expect(fixture.componentInstance.form()).toBeUndefined()
    expect(fixture.componentInstance.blockingReason()).toBe('XP.Onboarding.InstallFirst')
    const next: HTMLButtonElement = fixture.nativeElement.querySelector('footer button')
    expect(next.disabled).toBe(true)
    await fixture.componentInstance.continue()
    expect(progress.completeModel).not.toHaveBeenCalled()
    expect(fixture.nativeElement.textContent).toContain('Available Provider')
  })

  it('retains unsaved credentials in memory when switching providers and blocks progression until saved', async () => {
    const other = { ...provider, provider: 'other', label: { en_US: 'Other' } }
    server.refreshAiProviders.mockResolvedValue([provider, other])
    const fixture = await render()
    const page = fixture.componentInstance
    page.authorization().credentials.set({ api_key: 'draft-only' })
    fixture.detectChanges()
    expect(page.blockingReason()).toBe('XP.Onboarding.SaveAuthorizationFirst')
    page.selectProvider(other)
    fixture.detectChanges()
    await fixture.whenStable()
    page.selectProvider(provider)
    fixture.detectChanges()
    await fixture.whenStable()
    expect(page.authorization().credentials()).toEqual({ api_key: 'draft-only' })
    expect(progress.completeModel).not.toHaveBeenCalled()
  })

  it('selects an installed provider once its runtime becomes available', async () => {
    server.refreshAiProviders.mockResolvedValue([])
    server.getAllInOrg.mockReturnValue(of({ items: [] }))
    const fixture = await render()
    server.refreshAiProviders.mockResolvedValue([provider])
    await fixture.componentInstance.providerInstalled('installed-provider')
    fixture.detectChanges()
    expect(fixture.componentInstance.selectedProviderName()).toBe('installed')
    expect(fixture.componentInstance.pendingPluginName()).toBeNull()
    expect(progress.completeModel).not.toHaveBeenCalled()
  })
  it('restores the saved default provider and model after reloading the wizard', async () => {
    const other = { ...provider, provider: 'saved-provider', label: { en_US: 'Saved provider' } }
    const saved = {
      id: 'saved-connection',
      name: 'Saved connection',
      modelProvider: { id: 'saved-provider-id', providerName: 'saved-provider' },
      copilotModel: { copilotId: 'saved-connection', model: 'saved-model', modelType: AiModelTypeEnum.LLM }
    }
    server.getDefaultModelSetup.mockReturnValue(of(saved))
    server.refreshAiProviders.mockResolvedValue([provider, other])
    server.getAllInOrg.mockReturnValue(of({ items: [saved] }))
    const fixture = await render()
    expect(fixture.componentInstance.selectedProviderName()).toBe('saved-provider')
    expect(fixture.componentInstance.form().formGroup.controls.copilotModel.value).toEqual(saved.copilotModel)
    expect(progress.completeModel).not.toHaveBeenCalled()
  })
})
