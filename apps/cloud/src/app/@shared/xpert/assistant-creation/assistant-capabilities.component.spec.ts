import { TestBed } from '@angular/core/testing'
import { AiModelTypeEnum, type XpertTemplateSetup } from '@xpert-ai/contracts'
import { AssistantCapabilitiesComponent } from './assistant-capabilities.component'

describe('Assistant creation model selection', () => {
  const setup: XpertTemplateSetup = {
    canInstall: true,
    optionalCapabilities: [],
    requiredModelFeatures: [],
    models: [
      {
        id: 'opaque-choice-a',
        label: 'Shared model',
        copilotModel: { copilotId: 'connection-a', model: 'shared-model', modelType: AiModelTypeEnum.LLM }
      },
      {
        id: 'opaque-choice-b',
        label: 'Shared model',
        copilotModel: { copilotId: 'connection-b', model: 'shared-model', modelType: AiModelTypeEnum.LLM }
      }
    ]
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [AssistantCapabilitiesComponent] }).overrideComponent(
      AssistantCapabilitiesComponent,
      { set: { template: '' } }
    )
  })
  afterEach(() => TestBed.resetTestingModule())

  it('maps the shared picker selection to its original setup key, including the connection identity', () => {
    const fixture = TestBed.createComponent(AssistantCapabilitiesComponent)
    fixture.componentRef.setInput('setup', setup)
    const component = fixture.componentInstance
    component.modelId.set('opaque-choice-a')
    expect(component.selectedModel()).toEqual(setup.models[0].copilotModel)
    component.selectModel({ ...setup.models[1].copilotModel, options: { temperature: 0.5 } })
    expect(component.modelId()).toBe('opaque-choice-b')
    expect(component.selectedModel()).toEqual(setup.models[1].copilotModel)
  })

  it('rejects unavailable connections, model types, and changes while disabled', () => {
    const fixture = TestBed.createComponent(AssistantCapabilitiesComponent)
    fixture.componentRef.setInput('setup', setup)
    const component = fixture.componentInstance
    component.modelId.set('opaque-choice-a')
    component.selectModel({ ...setup.models[1].copilotModel, copilotId: 'unavailable' })
    component.selectModel({ ...setup.models[1].copilotModel, modelType: AiModelTypeEnum.TEXT_EMBEDDING })
    component.selectModel(null)
    expect(component.modelId()).toBe('opaque-choice-a')
    fixture.componentRef.setInput('disabled', true)
    component.selectModel(setup.models[1].copilotModel)
    expect(component.modelId()).toBe('opaque-choice-a')
  })

  it('prevents duplicate built-in capabilities and unavailable choices while accepting registry keys', () => {
    const fixture = TestBed.createComponent(AssistantCapabilitiesComponent)
    fixture.componentRef.setInput('setup', {
      ...setup,
      optionalCapabilities: [
        { key: 'scheduler', label: 'Schedule', description: '', enabled: true, available: true },
        { key: 'unavailable', label: 'Unavailable', description: '', available: false },
        { key: 'plugin.custom', label: 'Custom', description: '', available: true }
      ]
    })
    const component = fixture.componentInstance
    component.toggle('scheduler', true)
    component.toggle('unavailable', true)
    component.toggle('unknown', true)
    expect(component.selected()).toEqual([])
    component.toggle('plugin.custom', true)
    component.toggle('plugin.custom', true)
    expect(component.selected()).toEqual(['plugin.custom'])
    component.toggle('plugin.custom', false)
    expect(component.selected()).toEqual([])
  })
  it('shows no selectable models before setup and removes models no longer allowed by preflight', () => {
    const fixture = TestBed.createComponent(AssistantCapabilitiesComponent)
    const component = fixture.componentInstance
    expect(component.allowedModels()).toEqual([])
    fixture.componentRef.setInput('setup', setup)
    component.modelId.set('opaque-choice-a')
    expect(component.allowedModels()).toEqual(setup.models.map((option) => option.copilotModel))
    fixture.componentRef.setInput('setup', { ...setup, models: [setup.models[1]] })
    expect(component.selectedModel()).toBeNull()
    expect(component.allowedModels()).toEqual([setup.models[1].copilotModel])
  })
})
