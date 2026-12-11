jest.mock('@cloud/app/@core/state', () => ({
  API_PREFIX: '/api',
  Store: class Store {},
  OrganizationBaseCrudService: class OrganizationBaseCrudService {}
}))
jest.mock('@cloud/app/@core', () => ({
  XpertAPIService: class XpertAPIService {},
  XpertTemplateService: class XpertTemplateService {},
  XpertWorkspaceService: class XpertWorkspaceService {},
  getErrorMessage: (error: Error) => error.message
}))
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, of } from 'rxjs'
import { Store } from '@cloud/app/@core/state'
import { XpertAPIService, XpertTemplateService, XpertWorkspaceService } from '@cloud/app/@core'
import { TemplateInstallationService } from '@cloud/app/@core/services/template-installation.service'
import { AssistantCreateComponent } from './assistant-create.component'

const flush = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve()
}
describe('simple Assistant creation', () => {
  const setup = {
    canInstall: true,
    optionalCapabilities: [
      { key: 'cloud-computer', supportsQuickCreation: true },
      { key: 'requires-settings', supportsQuickCreation: false }
    ],
    models: [{ id: 'model-1', copilotModel: { copilotId: 'provider', model: 'test', modelType: 'llm' } }]
  }
  const operation = {
    id: 'operation',
    workspaceId: 'workspace',
    templateId: 'xpert-blank-assistant',
    assistantId: 'assistant',
    status: 'succeeded',
    publish: true
  }
  let create: jest.Mock
  let org: BehaviorSubject<string>
  beforeEach(() => {
    localStorage.clear()
    org = new BehaviorSubject('org-1')
    create = jest.fn().mockResolvedValue(operation)
    TestBed.configureTestingModule({
      imports: [AssistantCreateComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: Store,
          useValue: { user$: new BehaviorSubject({ id: 'user', tenantId: 'tenant' }), selectOrganizationId: () => org }
        },
        {
          provide: XpertWorkspaceService,
          useValue: {
            getAllMy: () =>
              of({
                items: [
                  { id: 'workspace', capabilities: { canWrite: true } },
                  { id: 'readonly', capabilities: { canWrite: false } }
                ]
              })
          }
        },
        { provide: XpertTemplateService, useValue: { getSetup: () => of(setup) } },
        { provide: TemplateInstallationService, useValue: { create, get: jest.fn().mockResolvedValue(operation) } },
        { provide: XpertAPIService, useValue: { getById: () => of({ id: 'assistant' }), refresh: jest.fn() } }
      ]
    }).overrideComponent(AssistantCreateComponent, { set: { template: '' } })
  })
  afterEach(() => {
    TestBed.resetTestingModule()
    localStorage.clear()
  })
  async function mount() {
    const fixture = TestBed.createComponent(AssistantCreateComponent)
    fixture.componentRef.setInput('publish', true)
    fixture.detectChanges()
    await flush()
    fixture.detectChanges()
    await flush()
    fixture.detectChanges()
    await flush()
    return fixture
  }
  it('offers only quick capabilities, validates basic information and creates through the durable installer', async () => {
    const fixture = await mount(),
      component = fixture.componentInstance
    expect(component.workspaces().map((item) => item.id)).toEqual(['workspace'])
    expect(component.setup()?.optionalCapabilities.map((item) => item.key)).toEqual(['cloud-computer'])
    component.form.controls.title.setValue('   ')
    component.next()
    expect(component.step()).toBe(0)
    component.form.setValue({ title: ' Research assistant ', description: 'Help research' })
    component.avatar.set({ emoji: { id: 'robot_face' } })
    component.selected.set(['cloud-computer'])
    fixture.detectChanges()
    await flush()
    component.next()
    expect(component.step()).toBe(1)
    await Promise.all([component.create(), component.create()])
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        publish: true,
        capabilities: ['cloud-computer'],
        basic: expect.objectContaining({
          title: 'Research assistant',
          avatar: { emoji: { id: 'robot_face' } },
          copilotModel: { copilotId: 'provider', model: 'test', modelType: 'llm' }
        })
      })
    )
    const completed = jest.fn()
    component.completed.subscribe(completed)
    await component.open()
    expect(completed).toHaveBeenCalledWith({ xpert: { id: 'assistant' }, status: 'published' })
    expect(component.state().operation).toBeNull()
    fixture.destroy()
  })
  it('discards a pending result after the organization changes', async () => {
    let finish: (value: typeof operation) => void
    create.mockImplementation(() => new Promise((done) => (finish = done)))
    const fixture = await mount(),
      component = fixture.componentInstance
    component.form.controls.title.setValue('Assistant')
    const pending = component.create()
    await flush()
    org.next('org-2')
    fixture.detectChanges()
    await flush()
    fixture.detectChanges()
    await flush()
    finish(operation)
    await pending
    expect(component.state().operation).toBeNull()
    fixture.destroy()
  })
})
