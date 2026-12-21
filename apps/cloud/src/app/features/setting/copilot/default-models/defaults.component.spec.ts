import { DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { NoopAnimationsModule } from '@angular/platform-browser/animations'
import { TranslateModule } from '@ngx-translate/core'
import {
  AiModelTypeEnum,
  AiProviderRole,
  DEFAULT_MODEL_DEFINITIONS,
  ParameterRule,
  RoleDefaultSetting
} from '@xpert-ai/contracts'
import { BehaviorSubject, of, Subject } from 'rxjs'
import { CopilotProviderService, CopilotServerService, Store } from '../../../../@core'
import { DefaultModelsDialogComponent } from './defaults.component'

describe('default model settings', () => {
  function setup(rows: RoleDefaultSetting[] = []) {
    const organization = new BehaviorSubject('org')
    const dialog = { close: jest.fn() }
    const server = {
      getDefaultModelImpact: () => of([{ role: 'primary', assistants: 2, agents: 3 }]),
      getRoleDefaults: jest.fn().mockReturnValue(of(rows)),
      saveRoleDefaults: jest.fn().mockReturnValue(of(rows)),
      getManagementCopilotModels: jest
        .fn()
        .mockReturnValue(of([{ id: 'connection', modelProvider: { id: 'provider' } }]))
    }
    const providers = { getModelParameterRules: jest.fn().mockReturnValue(of([])) }
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: CopilotServerService, useValue: server },
        { provide: CopilotProviderService, useValue: providers },
        { provide: DialogRef, useValue: dialog },
        { provide: Store, useValue: { selectOrganizationId: () => organization } }
      ]
    })
    return {
      component: TestBed.runInInjectionContext(() => new DefaultModelsDialogComponent()),
      providers,
      server,
      dialog,
      organization
    }
  }
  const row = (role: RoleDefaultSetting['role'], modelType: AiModelTypeEnum): RoleDefaultSetting => ({
    role,
    mode: 'fixed',
    available: true,
    sourceOrganizationId: 'org',
    binding: { copilotId: 'connection', model: role, modelType }
  })
  afterEach(() => TestBed.resetTestingModule())

  it('keeps all eleven selectors constrained to their real types', async () => {
    const { component } = setup()
    await component.load()
    component.settings.set(DEFAULT_MODEL_DEFINITIONS.map((definition) => row(definition.role, definition.modelType)))
    expect(component.settings().map((item) => component.type(item.role))).toEqual([
      AiModelTypeEnum.LLM,
      AiModelTypeEnum.LLM,
      AiModelTypeEnum.LLM,
      AiModelTypeEnum.TEXT_EMBEDDING,
      AiModelTypeEnum.REALTIME,
      AiModelTypeEnum.TTS,
      AiModelTypeEnum.SPEECH2TEXT,
      AiModelTypeEnum.IMAGE,
      AiModelTypeEnum.VIDEO,
      AiModelTypeEnum.RERANK,
      AiModelTypeEnum.MODERATION
    ])
  })

  it('renders the selected role and model before saving and undoes the change without a write', async () => {
    const primary = row('primary', AiModelTypeEnum.LLM)
    const server = {
      getDefaultModelImpact: () => of([]),
      getRoleDefaults: () => of([primary]),
      saveRoleDefaults: jest.fn(),
      getCopilotModels: () => of([])
    }
    await TestBed.configureTestingModule({
      imports: [DefaultModelsDialogComponent, TranslateModule.forRoot(), NoopAnimationsModule],
      providers: [
        { provide: DialogRef, useValue: { close: jest.fn() } },
        { provide: CopilotProviderService, useValue: {} },
        { provide: Store, useValue: { selectOrganizationId: () => of('org') } }
      ]
    })
      .overrideComponent(DefaultModelsDialogComponent, {
        set: { providers: [{ provide: CopilotServerService, useValue: server }] }
      })
      .compileComponents()
    const fixture = TestBed.createComponent(DefaultModelsDialogComponent)
    const component = fixture.componentInstance
    await component.load()
    component.setMode('primary', 'disabled')
    fixture.detectChanges()
    const root: HTMLElement = fixture.nativeElement
    const preview = root.querySelector('section[aria-live="polite"]')
    expect(preview?.textContent).toContain('primary')
    expect(preview?.textContent).toContain('XP.Copilot.Management.NotConfigured')
    preview?.querySelector('button')?.click()
    expect(component.changes()).toHaveLength(0)
    expect(server.saveRoleDefaults).not.toHaveBeenCalled()
  })

  it('saves only changed roles and leaves the remaining settings alone', async () => {
    const primary = row('primary', AiModelTypeEnum.LLM)
    const { component, server } = setup([primary, row('secondary', AiModelTypeEnum.LLM)])
    await component.load()
    await component.save()
    expect(server.saveRoleDefaults).not.toHaveBeenCalled()
    const next = { ...primary.binding, model: 'another' }
    component.setBinding('primary', next)
    expect(component.changes()).toMatchObject([{ before: primary, row: { binding: next } }])
    await component.save()
    expect(server.saveRoleDefaults).toHaveBeenCalledWith([{ mode: 'fixed', role: 'primary', binding: next }])
  })

  it('keeps a deliberate mode switch even when the resolved model is identical', async () => {
    const primary = row('primary', AiModelTypeEnum.LLM)
    const { component, server } = setup([{ ...primary, inheritedBinding: primary.binding, inheritedAvailable: true }])
    await component.load()
    component.setMode('primary', 'inherit')
    expect(component.changes()).toHaveLength(1)
    component.resetRole('primary')
    expect(component.changes()).toHaveLength(0)
    component.setMode('primary', 'inherit')
    await component.save()
    expect(server.saveRoleDefaults).toHaveBeenCalledWith([{ role: 'primary', mode: 'inherit' }])
  })

  it('distinguishes a connection change from a parameter change and resets a single role', async () => {
    const primary = row('primary', AiModelTypeEnum.LLM)
    const secondary = row('secondary', AiModelTypeEnum.LLM)
    const { component } = setup([primary, secondary])
    await component.load()
    component.setBinding('primary', { ...primary.binding, copilotId: 'second' })
    component.setBinding('secondary', { ...secondary.binding, options: { temperature: 0 } })
    expect(component.changes()).toMatchObject([{ connectionChanged: true }, { parametersChanged: true }])
    component.resetRole('primary')
    expect(component.changes()).toMatchObject([{ row: { role: 'secondary' }, parametersChanged: true }])
    component.setBinding('secondary', secondary.binding)
    expect(component.changes()).toHaveLength(0)
  })

  it('never submits an edit to a newly selected organization', async () => {
    const { component, server, organization, dialog } = setup([row('primary', AiModelTypeEnum.LLM)])
    await component.load()
    component.setMode('primary', 'disabled')
    organization.next('another')
    await component.save()
    expect(server.saveRoleDefaults).not.toHaveBeenCalled()
    expect(dialog.close).toHaveBeenCalled()
  })

  it('ignores late parameter rules after another default is opened', async () => {
    const { component, providers } = setup()
    const earlier = new Subject<ParameterRule[]>()
    providers.getModelParameterRules.mockReturnValueOnce(earlier)
    const pending = component.editParameters(row(AiProviderRole.Primary, AiModelTypeEnum.LLM))
    await Promise.resolve()
    const currentRules = [{ name: 'voice', type: 'string', required: false }] as ParameterRule[]
    providers.getModelParameterRules.mockReturnValueOnce(of(currentRules))
    await component.editParameters(row(AiModelTypeEnum.TTS, AiModelTypeEnum.TTS))
    earlier.next([{ name: 'temperature', type: 'float', required: false }] as ParameterRule[])
    await pending
    expect(component.rules()).toEqual(currentRules)
    expect(component.parameterModel()?.modelType).toBe(AiModelTypeEnum.TTS)
    expect(component.parametersLoading()).toBe(false)
  })

  it('discards an error returned after leaving the parameter step', async () => {
    const { component, providers } = setup()
    const response = new Subject<ParameterRule[]>()
    providers.getModelParameterRules.mockReturnValueOnce(response)
    const pending = component.editParameters(row(AiProviderRole.Primary, AiModelTypeEnum.LLM))
    await Promise.resolve()
    component.cancelParameters()
    response.error(new Error('Request failed'))
    await pending
    expect(component.editingRole()).toBeNull()
    expect(component.parameterError()).toBe('')
    expect(component.rules()).toEqual([])
  })
})
