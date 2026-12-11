jest.mock('../../../@core', () => ({
  AiFeatureEnum: { FEATURE_COPILOT: 'FEATURE_COPILOT' },
  AiModelTypeEnum: { LLM: 'llm' },
  CopilotServerService: class CopilotServerService {},
  Store: class Store {},
  ToastrService: class ToastrService {},
  getErrorMessage: (error: unknown) => String(error)
}))
jest.mock('./clawxpert.facade', () => ({ ClawXpertFacade: class ClawXpertFacade {} }))
jest.mock('./clawxpert-bootstrap.service', () => ({
  ClawXpertBootstrapService: class ClawXpertBootstrapService {},
  resolveFirstClawXpertLlmModel: (
    items: Array<{ id: string; providerWithModels?: { models?: Array<{ model: string }> } }> | null
  ) => {
    const copilot = items?.find((item) => item.providerWithModels?.models?.length)
    return copilot
      ? { copilotId: copilot.id, model: copilot.providerWithModels?.models?.[0].model, modelType: 'llm' }
      : null
  }
}))
jest.mock('@cloud/app/@shared/applications/setup-applications.component', () => {
  const { Component, Input, signal } = jest.requireActual('@angular/core')
  @Component({ standalone: true, selector: 'xp-setup-applications', template: '' })
  class SetupApplicationsComponent {
    @Input() embedded = false
    @Input() disabled = false
    @Input() workspaceDataScope = 'shared'
    busy = signal(false)
    hasActiveSetup = () => this.busy()
  }
  return { SetupApplicationsComponent }
})
jest.mock('../../../@shared/copilot', () => {
  const { Component, EventEmitter, forwardRef, Input, Output } = jest.requireActual('@angular/core')
  const { NG_VALUE_ACCESSOR } = jest.requireActual('@angular/forms')

  @Component({
    standalone: true,
    selector: 'copilot-model-select',
    template: '',
    providers: [
      {
        provide: NG_VALUE_ACCESSOR,
        useExisting: forwardRef(() => CopilotModelSelectComponent),
        multi: true
      }
    ]
  })
  class CopilotModelSelectComponent {
    @Input() hiddenLabel = false
    @Input() label: unknown
    @Input() modelType: unknown
    @Input() readonly = false
    @Input() ngModel: unknown
    @Output() ngModelChange = new EventEmitter<unknown>()

    writeValue() {}
    registerOnChange() {}
    registerOnTouched() {}
  }

  @Component({
    standalone: true,
    selector: 'xp-copilot-config-form',
    template: ''
  })
  class CopilotConfigFormComponent {
    @Input() copilot: unknown
    @Output() saved = new EventEmitter<void>()
    formGroup = {
      value: {
        copilotModel: {
          copilotId: 'copilot-primary',
          model: 'gpt-4.1',
          modelType: 'llm'
        }
      },
      patchValue: jest.fn((value: { copilotModel?: unknown }) => {
        if (value.copilotModel) {
          this.formGroup.value.copilotModel = value.copilotModel as {
            copilotId: string
            model: string
            modelType: string
          }
        }
      })
    }
    canSubmit = jest.fn(() => true)
    hasSelectedModel = jest.fn(() => true)
    submit = jest.fn(async () => true)
  }

  return {
    CopilotConfigFormComponent,
    CopilotModelSelectComponent
  }
})

import { DialogRef } from '@angular/cdk/dialog'
import type { WritableSignal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router'
import { By } from '@angular/platform-browser'
import { TranslateModule } from '@ngx-translate/core'
import { of, Subject } from 'rxjs'
import { CopilotServerService, Store, ToastrService } from '../../../@core'
import { PLUGIN_APPLICATION_API } from '../../../@core/services/plugin-application.service'
import { SetupApplicationsComponent } from '@cloud/app/@shared/applications/setup-applications.component'
import { ClawXpertBootstrapService } from './clawxpert-bootstrap.service'
import { ClawXpertFacade } from './clawxpert.facade'
import { ClawXpertSetupWizardComponent } from './clawxpert-setup-wizard.component'

const models = [{ id: 'copilot-primary', providerWithModels: { models: [{ model: 'gpt-4.1', model_type: 'llm' }] } }]
async function flushPromises() {
  for (let index = 0; index < 8; index++) await Promise.resolve()
}

describe('ClawXpert setup with organization applications', () => {
  const bootstrap = { createClawXpert: jest.fn() }
  const facade = { bindPublishedXpert: jest.fn() }
  const dialogRef = { close: jest.fn() }
  const copilot = {
    getDefaultModelSetup: jest.fn(),
    getCopilotModels: jest.fn(),
    prepareDefaultModelSetup: jest.fn(),
    refresh: jest.fn()
  }
  const store = { featureContextHydrated: true, hasFeatureEnabled: jest.fn() }
  const toastr = { error: jest.fn() }
  const route = { snapshot: { queryParamMap: convertToParamMap({}) } }
  beforeEach(async () => {
    jest.resetAllMocks()
    route.snapshot.queryParamMap = convertToParamMap({})
    bootstrap.createClawXpert.mockResolvedValue({ id: 'clawxpert', title: 'ClawXpert' })
    facade.bindPublishedXpert.mockResolvedValue(undefined)
    copilot.getDefaultModelSetup.mockReturnValue(of({ id: 'copilot-primary', enabled: true }))
    copilot.getCopilotModels.mockReturnValue(of(models))
    copilot.prepareDefaultModelSetup.mockReturnValue(of({}))
    store.hasFeatureEnabled.mockReturnValue(true)
    await TestBed.configureTestingModule({
      imports: [ClawXpertSetupWizardComponent, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: route },
        { provide: ClawXpertBootstrapService, useValue: bootstrap },
        { provide: ClawXpertFacade, useValue: facade },
        { provide: DialogRef, useValue: dialogRef },
        { provide: CopilotServerService, useValue: copilot },
        { provide: Store, useValue: store },
        { provide: ToastrService, useValue: toastr }
      ]
    }).compileComponents()
  })

  async function render() {
    const fixture = TestBed.createComponent(ClawXpertSetupWizardComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    return fixture
  }

  it('keeps the guide open until selected applications finish initializing', async () => {
    const fixture = await render()
    const catalog: { busy: WritableSignal<boolean> } = fixture.debugElement.query(
      By.directive(SetupApplicationsComponent)
    ).componentInstance
    catalog.busy.set(true)
    fixture.detectChanges()
    expect(fixture.componentInstance.canCreateXpert()).toBe(false)
    fixture.componentInstance.completeInitialization()
    await flushPromises()
    expect(bootstrap.createClawXpert).not.toHaveBeenCalled()
    catalog.busy.set(false)
    fixture.detectChanges()
    expect(fixture.componentInstance.canCreateXpert()).toBe(true)
  })

  it('embeds the shared applications catalog with the default-organization setup API', async () => {
    const fixture = await render()
    const catalog = fixture.debugElement.query(By.directive(SetupApplicationsComponent))
    expect(catalog.componentInstance.embedded).toBe(true)
    expect(catalog.injector.get(PLUGIN_APPLICATION_API)).toBe('/api/system/setup/apps')
    expect(fixture.nativeElement.querySelector('[data-clawxpert-recommended-templates]')).toBeNull()
    expect(fixture.nativeElement.querySelector('z-checkbox')).toBeNull()
    expect(fixture.nativeElement.querySelector('copilot-model-select')).toBeNull()
    expect(fixture.nativeElement.querySelector('xp-copilot-config-form')).toBeNull()
    expect(fixture.componentInstance.canCreateXpert()).toBe(true)
    expect(bootstrap.createClawXpert).not.toHaveBeenCalled()
  })

  it('restores runtime data isolation after returning from application setup', async () => {
    route.snapshot.queryParamMap = convertToParamMap({ workspaceDataScope: 'user' })
    const fixture = await render()
    expect(fixture.componentInstance.isolateWorkspaceData()).toBe(true)
    expect(
      fixture.debugElement.query(By.directive(SetupApplicationsComponent)).componentInstance.workspaceDataScope
    ).toBe('user')
  })

  it('waits for model lookup before preparing a missing primary model', async () => {
    const pendingModels = new Subject<typeof models>()
    copilot.getCopilotModels.mockReturnValue(pendingModels)
    copilot.getDefaultModelSetup.mockReturnValue(of(null))
    const fixture = await render()
    expect(fixture.componentInstance.canCreateXpert()).toBe(false)
    expect(copilot.prepareDefaultModelSetup).not.toHaveBeenCalled()
    pendingModels.next([])
    fixture.detectChanges()
    await flushPromises()
    expect(copilot.prepareDefaultModelSetup).toHaveBeenCalledWith('primary')
  })

  it('saves model configuration before enabling ClawXpert initialization', async () => {
    copilot.getCopilotModels.mockReturnValue(of([]))
    const fixture = await render()
    expect(fixture.componentInstance.canCreateXpert()).toBe(false)
    expect(fixture.nativeElement.querySelector('xp-copilot-config-form')).not.toBeNull()
    await fixture.componentInstance.saveModelProvider()
    fixture.detectChanges()
    expect(copilot.refresh).toHaveBeenCalled()
    expect(fixture.componentInstance.canCreateXpert()).toBe(true)
    expect(fixture.nativeElement.querySelector('xp-copilot-config-form')).toBeNull()
  })

  it('shows the disabled model feature without preparing a provider', async () => {
    copilot.getCopilotModels.mockReturnValue(of([]))
    store.hasFeatureEnabled.mockReturnValue(false)
    const fixture = await render()
    expect(fixture.nativeElement.querySelector('xp-copilot-config-form')).toBeNull()
    expect(fixture.nativeElement.textContent).toContain('XP.Chat.ClawXpert.CopilotFeatureDisabled')
    expect(copilot.prepareDefaultModelSetup).not.toHaveBeenCalled()
  })

  it.each(['shared', 'user'])('creates and binds ClawXpert with %s runtime files', async (scope) => {
    const fixture = await render()
    fixture.componentInstance.isolateWorkspaceData.set(scope === 'user')
    fixture.componentInstance.completeInitialization()
    await flushPromises()
    expect(bootstrap.createClawXpert).toHaveBeenCalledWith(
      { copilotId: 'copilot-primary', model: 'gpt-4.1', modelType: 'llm' },
      { suppressAutoPublishWarning: true, workspaceDataScope: scope }
    )
    expect(facade.bindPublishedXpert).toHaveBeenCalledWith(
      { id: 'clawxpert', title: 'ClawXpert' },
      {
        bindNextConversationToXpert: true,
        navigateToChat: true,
        notifySuccess: false,
        notifyError: false,
        rethrowOnError: true
      }
    )
    expect(dialogRef.close).toHaveBeenCalledTimes(1)
  })

  it('disables application navigation, repeat submission and exit while creation is pending', async () => {
    let complete!: (value: { id: string }) => void
    bootstrap.createClawXpert.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve
      })
    )
    const fixture = await render()
    const component = fixture.componentInstance
    component.completeInitialization()
    component.completeInitialization()
    component.cancelInitialization()
    fixture.detectChanges()
    expect(bootstrap.createClawXpert).toHaveBeenCalledTimes(1)
    expect(dialogRef.close).not.toHaveBeenCalled()
    expect(fixture.nativeElement.querySelector('[data-clawxpert-initialization-status]').textContent).toContain(
      'XP.Chat.ClawXpert.InitializingDefault'
    )
    expect(fixture.debugElement.query(By.directive(SetupApplicationsComponent)).componentInstance.disabled).toBe(true)
    complete({ id: 'clawxpert' })
    await flushPromises()
    expect(dialogRef.close).toHaveBeenCalledTimes(1)
  })

  it.each(['create', 'bind'])('keeps the dialog open and preserves the cause when %s fails', async (operation) => {
    const error = new Error('initialization failed')
    if (operation === 'create') bootstrap.createClawXpert.mockRejectedValue(error)
    else facade.bindPublishedXpert.mockRejectedValue(error)
    const fixture = await render()
    fixture.componentInstance.completeInitialization()
    await flushPromises()
    fixture.detectChanges()
    expect(dialogRef.close).not.toHaveBeenCalled()
    expect(fixture.componentInstance.creatingXpert()).toBe(false)
    expect(fixture.nativeElement.querySelector('[data-clawxpert-initialization-error]').textContent).toContain(
      error.message
    )
  })

  it('allows leaving before initialization', async () => {
    const fixture = await render()
    fixture.componentInstance.cancelInitialization()
    expect(dialogRef.close).toHaveBeenCalledTimes(1)
    expect(bootstrap.createClawXpert).not.toHaveBeenCalled()
  })
})
