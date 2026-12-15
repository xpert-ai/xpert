jest.mock('@cloud/app/@core', () => ({
  Store: class Store {},
  getErrorMessage: (error: Error) => error.message
}))
import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject } from 'rxjs'
import { Store } from '@cloud/app/@core'
import { BosiService } from '@cloud/app/@core/services/bosi.service'
import { BosiOnboardingComponent } from './bosi-onboarding.component'
import type { BosiSetup } from '@xpert-ai/contracts'

const available: BosiSetup = {
  assistantId: null,
  progress: null,
  capabilities: [
    { key: 'request-user-input', label: 'Ask', description: '', available: true },
    { key: 'desktop-shell', label: 'Shell', description: '', available: false, supportedClients: ['desktop'] },
    { key: 'scheduler', label: 'Schedule', description: '', available: true, enabled: true }
  ],
  setup: {
    canInstall: true,
    defaultModelId: 'model-1',
    optionalCapabilities: [{ key: 'request-user-input', label: 'Ask', description: '' }],
    requiredModelFeatures: [],
    models: [
      { id: 'model-1', label: 'Model', copilotModel: { copilotId: 'provider-1', model: 'model', modelType: 'llm' } }
    ]
  }
}
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}
describe('Web Bosi onboarding', () => {
  let api: { setup: jest.Mock; create: jest.Mock; welcome: jest.Mock }
  let org: BehaviorSubject<string>
  beforeEach(() => {
    api = { setup: jest.fn().mockResolvedValue(available), create: jest.fn(), welcome: jest.fn() }
    org = new BehaviorSubject('org-1')
    TestBed.configureTestingModule({
      imports: [BosiOnboardingComponent, TranslateModule.forRoot()],
      providers: [
        { provide: BosiService, useValue: api },
        { provide: Store, useValue: { user$: new BehaviorSubject({ id: 'user-1' }), selectOrganizationId: () => org } }
      ]
    }).overrideComponent(BosiOnboardingComponent, { set: { template: '' } })
  })
  afterEach(() => {
    TestBed.resetTestingModule()
    jest.useRealTimers()
  })
  it('uses the existing cross-client assistant without creating another one', async () => {
    api.setup.mockResolvedValue({ assistantId: 'existing', progress: null })
    const fixture = TestBed.createComponent(BosiOnboardingComponent),
      completed = jest.fn()
    fixture.componentInstance.completed.subscribe(completed)
    fixture.detectChanges()
    await flush()
    expect(completed).toHaveBeenCalledWith({ assistantId: 'existing', threadId: null })
    expect(api.create).not.toHaveBeenCalled()
    expect(api.welcome).not.toHaveBeenCalled()
  })
  it('preflights a catalog capability and creates only with the selected model', async () => {
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    fixture.detectChanges()
    await flush()
    const component = fixture.componentInstance
    expect(component.step()).toBe('intro')
    expect(component.modelId()).toBe('model-1')
    expect(component.unavailable()['desktop-shell']).toBeTruthy()
    api.create.mockResolvedValue({
      assistantId: 'created',
      progress: {
        phase: 'welcome_pending',
        capabilities: ['request-user-input'],
        modelId: 'model-1',
        threadId: 'welcome-1'
      }
    })
    api.welcome.mockResolvedValue({
      assistantId: 'created',
      progress: {
        phase: 'welcome_running',
        capabilities: ['request-user-input'],
        modelId: 'model-1',
        threadId: 'welcome-1'
      }
    })
    const completed = jest.fn()
    component.completed.subscribe(completed)
    await component.select(['request-user-input'])
    await component.create()
    expect(api.create).toHaveBeenCalledWith(['request-user-input'], 'model-1')
    expect(completed).toHaveBeenCalledWith({ assistantId: 'created', threadId: 'welcome-1' })
  })
  it('does not submit built-in, unavailable or unknown capabilities', async () => {
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    fixture.detectChanges()
    await flush()
    api.setup.mockClear()
    for (const key of ['scheduler', 'desktop-shell', 'unknown']) await fixture.componentInstance.select([key])
    expect(api.setup).not.toHaveBeenCalled()
    expect(fixture.componentInstance.selected()).toEqual([])
  })
  it('restores saved cross-client choices and the model without rewriting them', async () => {
    api.setup.mockResolvedValue({
      ...available,
      progress: { phase: 'installing', capabilities: ['desktop-shell'], modelId: 'model-1', threadId: 'welcome' }
    })
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    fixture.detectChanges()
    await flush()
    const component = fixture.componentInstance
    expect(component.step()).toBe('capabilities')
    expect(component.selected()).toEqual(['desktop-shell'])
    expect(component.modelId()).toBe('model-1')
    await component.select(['request-user-input'])
    expect(component.selected()).toEqual(['desktop-shell'])
    expect(api.create).not.toHaveBeenCalled()
  })
  it('keeps startup failures in reconnecting state until the service responds', async () => {
    api.setup
      .mockImplementationOnce(() => {
        throw new HttpErrorResponse({ status: 503 })
      })
      .mockResolvedValue(available)
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    fixture.detectChanges()
    await flush()
    expect(fixture.componentInstance.restarting()).toBe(true)
    expect(fixture.componentInstance.error()).toBe('')
    await new Promise((resolve) => setTimeout(resolve, 2100))
    await flush()
    expect(fixture.componentInstance.step()).toBe('intro')
    expect(fixture.componentInstance.restarting()).toBe(false)
    fixture.destroy()
  })
  it('ignores a stale setup response after switching organizations', async () => {
    let resolve: (value: BosiSetup) => void
    api.setup.mockImplementationOnce(() => new Promise<BosiSetup>((done) => (resolve = done)))
    const fixture = TestBed.createComponent(BosiOnboardingComponent),
      completed = jest.fn()
    fixture.componentInstance.completed.subscribe(completed)
    fixture.detectChanges()
    await flush()
    org.next('org-2')
    fixture.detectChanges()
    await flush()
    resolve({ assistantId: 'other-org', progress: null })
    await flush()
    expect(completed).not.toHaveBeenCalled()
    expect(fixture.componentInstance.step()).toBe('intro')
  })
  it('restores an unfinished personal draft and saves subsequent navigation independently of creation', async () => {
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    const draft = { step: 'capabilities', capabilities: ['request-user-input'], modelId: 'model-1', deferred: false }
    const saveDraft = jest.fn().mockResolvedValue(undefined)
    fixture.componentRef.setInput('draft', draft)
    fixture.componentRef.setInput('saveDraft', saveDraft)
    fixture.detectChanges()
    await flush()
    expect(fixture.componentInstance.step()).toBe('capabilities')
    expect(fixture.componentInstance.selected()).toEqual(draft.capabilities)
    await fixture.componentInstance.goTo('intro')
    expect(saveDraft).toHaveBeenCalledWith({ ...draft, step: 'intro' })
    expect(api.create).not.toHaveBeenCalled()
  })
  it('does not advance or create if persisting the draft fails', async () => {
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    fixture.componentRef.setInput('saveDraft', jest.fn().mockRejectedValue(new Error('Save failed')))
    fixture.detectChanges()
    await flush()
    await fixture.componentInstance.goTo('services')
    expect(fixture.componentInstance.step()).toBe('intro')
    expect(fixture.componentInstance.error()).toBe('Save failed')
    expect(api.create).not.toHaveBeenCalled()
  })
  it('allows model saving to recover after a failed draft write', async () => {
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    const saveDraft = jest.fn().mockRejectedValueOnce(new Error('Save failed')).mockResolvedValue(undefined)
    fixture.componentRef.setInput('saveDraft', saveDraft)
    fixture.detectChanges()
    await flush()
    const component = fixture.componentInstance
    await component.selectModel('model-1')
    expect(component.error()).toBe('Save failed')
    expect(component.canCreate()).toBe(false)
    await component.selectModel('model-1')
    expect(component.error()).toBe('')
    expect(component.canCreate()).toBe(true)
    expect(api.create).not.toHaveBeenCalled()
  })
  it('waits for the model draft to be saved before allowing creation', async () => {
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    let done: () => void
    const saveDraft = jest.fn(() => new Promise<void>((resolve) => (done = resolve)))
    fixture.componentRef.setInput('saveDraft', saveDraft)
    fixture.detectChanges()
    await flush()
    const component = fixture.componentInstance
    const saving = component.selectModel('model-1')
    expect(component.busy()).toBe(true)
    await component.create()
    await component.selectModel('another-model')
    expect(api.create).not.toHaveBeenCalled()
    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(component.modelId()).toBe('model-1')
    done()
    await saving
    expect(component.busy()).toBe(false)
    expect(component.canCreate()).toBe(true)
  })
  it('ignores a step transition save that finishes after an organization change', async () => {
    const fixture = TestBed.createComponent(BosiOnboardingComponent)
    let done: () => void
    fixture.componentRef.setInput(
      'saveDraft',
      () =>
        new Promise<void>((resolve) => {
          done = resolve
        })
    )
    fixture.detectChanges()
    await flush()
    const transition = fixture.componentInstance.goTo('services')
    org.next('org-2')
    fixture.detectChanges()
    await flush()
    done()
    await transition
    expect(fixture.componentInstance.step()).toBe('intro')
  })
})
