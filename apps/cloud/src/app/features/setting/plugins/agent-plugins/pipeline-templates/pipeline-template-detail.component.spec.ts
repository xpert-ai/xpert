import { signal } from '@angular/core'
import { TestBed, ComponentFixture } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { provideRouter } from '@angular/router'
import { OverlayContainer } from '@angular/cdk/overlay'
import { agentPipelineTemplateSchema, type PipelineTemplateVersion } from '@xpert-ai/contracts'
import { PipelineTemplateManagementService } from '@cloud/app/@core/services/pipeline-template-management.service'
import { PipelineTemplateDetailComponent } from './pipeline-template-detail.component'
import { fileDifference } from './file-difference'
const mockScope = signal({ level: 'organization', organizationId: 'one' })
jest.mock('@cloud/app/@core/state', () => ({ injectActiveScope: () => mockScope }))
jest.mock('@cloud/app/@core/providers/translate', () => ({ injectLanguage: () => () => 'en' }))
jest.mock('@cloud/app/@core', () => ({
  getErrorMessage: (error: Error) => error.message,
  injectToastr: () => ({ error: jest.fn() })
}))
const version = (id: string, key = 'test', current = true): PipelineTemplateVersion => ({
  packageId: id,
  packageName: 'example',
  reference: {
    kind: 'pipeline_template',
    bindingId: id,
    version: id,
    digest: 'a'.repeat(64),
    contentDigest: 'b'.repeat(64),
    key
  },
  declaration: agentPipelineTemplateSchema.parse({
    schemaVersion: 1,
    key,
    version: '1.0.0',
    title: id,
    projectTypes: [{ applicationKey: 'platform', projectTypeKey: 'general' }],
    pipeline: 'pipeline.json',
    form: 'form.json'
  }),
  files: ['plugin.json'],
  source: { kind: 'workarea', platformCatalog: false },
  enabled: true,
  current,
  canManage: true,
  activeBindingId: id,
  createdAt: '2026-12-09T00:00:00Z'
})
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
describe('Pipeline template resource detail', () => {
  let fixture: ComponentFixture<PipelineTemplateDetailComponent>, component: PipelineTemplateDetailComponent
  const api = { list: jest.fn(), projects: jest.fn(), file: jest.fn(), copy: jest.fn(), action: jest.fn() }
  const create = async (packageId?: string) => {
    fixture = TestBed.createComponent(PipelineTemplateDetailComponent)
    component = fixture.componentInstance
    fixture.componentRef.setInput('packageName', 'example')
    fixture.componentRef.setInput('templateKey', 'test')
    if (packageId) fixture.componentRef.setInput('packageId', packageId)
    fixture.detectChanges()
    await settle()
    fixture.detectChanges()
  }
  beforeEach(async () => {
    jest.resetAllMocks()
    mockScope.set({ level: 'organization', organizationId: 'one' })
    api.list.mockResolvedValue([
      version('one', 'test', false),
      version('two'),
      version('other', 'other'),
      { ...version('foreign'), packageName: 'foreign' }
    ])
    api.projects.mockResolvedValue({
      projects: [{ id: 'p', name: 'Project', canManage: true, assistants: [{ id: 'a', name: 'Assistant' }] }],
      usages: []
    })
    api.file.mockResolvedValue({ content: 'file', path: 'plugin.json' })
    await TestBed.configureTestingModule({
      imports: [PipelineTemplateDetailComponent, TranslateModule.forRoot()],
      providers: [provideRouter([]), { provide: PipelineTemplateManagementService, useValue: api }]
    }).compileComponents()
  })
  afterEach(() => fixture.destroy())
  it('shows only the requested package template, opening the current version by default', async () => {
    await create()
    expect(component.versionOptions().map((item) => item.packageId)).toEqual(['one', 'two'])
    expect(component.selected()?.packageId).toBe('two')
    expect(fixture.nativeElement.textContent).toContain('XP.PipelineTemplates.ResourceType')
  })
  it('opens the version of the package being viewed when it is specified', async () => {
    await create('one')
    expect(component.selected()?.packageId).toBe('one')
  })
  it('does not manage package availability from the resource detail', async () => {
    await create()
    expect(fixture.nativeElement.textContent).not.toContain('DisableSource')
  })
  it('shows each using project once and keeps usage scoped to the selected resource version', async () => {
    await create()
    component.destinations.set({
      projects: component.destinations().projects,
      usages: [
        { projectId: 'p', bindingId: 'first', reference: version('two').reference },
        { projectId: 'p', bindingId: 'second', reference: version('two').reference },
        { projectId: 'other', bindingId: 'third', reference: version('one').reference }
      ]
    })
    fixture.detectChanges()
    expect(component.usages().map((usage) => usage.projectId)).toEqual(['p'])
    expect(fixture.nativeElement.querySelectorAll('a[href="/project/p/pipelines"]')).toHaveLength(1)
    component.selectVersion(component.key(version('one')))
    expect(component.usages().map((usage) => usage.projectId)).toEqual(['other'])
  })
  it('ignores a stale file response after another selection', async () => {
    await create()
    let resolve!: (value: { content: string; path: string }) => void
    api.file.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    component.showDetail('files')
    component.selectVersion(component.key(version('one')))
    await settle()
    resolve({ content: 'stale', path: 'plugin.json' })
    await settle()
    expect(component.contents()).toBe('file')
    expect(component.selected()?.packageId).toBe('one')
  })
  it('reads declaration files only when their detail tab opens', async () => {
    await create()
    expect(api.file).not.toHaveBeenCalled()
    expect(fixture.nativeElement.querySelector('pre')).toBeNull()
    component.showDetail('files')
    await settle()
    fixture.detectChanges()
    expect(api.file).toHaveBeenLastCalledWith(version('two').reference, 'plugin.json')
  })
  it('opens copying on demand in a dialog without loading it eagerly', async () => {
    await create()
    const overlay = TestBed.inject(OverlayContainer).getContainerElement()
    expect(overlay.querySelector('[role="dialog"]')).toBeNull()
    const trigger = [...fixture.nativeElement.querySelectorAll('button')].find((button: HTMLButtonElement) =>
      button.textContent.includes('XP.PipelineTemplates.Copy')
    )
    trigger.click()
    fixture.detectChanges()
    await settle()
    const dialog = overlay.querySelector('[role="dialog"]')
    expect(dialog.textContent).toContain('XP.PipelineTemplates.CopyNotice')
    expect(dialog.textContent).not.toContain('XP.PipelineTemplates.RequestAndReceipt')
  })
  it('emits back to the package resource list', async () => {
    await create()
    const back = jest.fn()
    component.back.subscribe(back)
    fixture.nativeElement.querySelector('button').click()
    expect(back).toHaveBeenCalled()
  })
  it('renders exact insertion and removal hunks without claiming unchanged files differ', () => {
    expect(fileDifference('a\nb', 'a\nx\nb')).toBe('@@ -2,0 +2,1 @@\n+ x')
    expect(fileDifference('a\nx\nb', 'a\nb')).toBe('@@ -2,1 +2,0 @@\n- x')
    expect(fileDifference('same', 'same')).toBe('')
  })
})
