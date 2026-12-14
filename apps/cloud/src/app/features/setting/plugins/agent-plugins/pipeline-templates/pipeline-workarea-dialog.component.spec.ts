import { signal } from '@angular/core'
import { TestBed, ComponentFixture } from '@angular/core/testing'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { TranslateModule } from '@ngx-translate/core'
import { provideRouter } from '@angular/router'
import { PipelineTemplateManagementService } from '@cloud/app/@core/services/pipeline-template-management.service'
import { PipelineWorkareaDialogComponent, type PipelineWorkareaDialogData } from './pipeline-workarea-dialog.component'
const mockScope = signal({ level: 'organization', organizationId: 'one' })
jest.mock('@cloud/app/@core/state', () => ({ injectActiveScope: () => mockScope }))
jest.mock('@cloud/app/@core', () => ({
  getErrorMessage: (error: Error) => error.message,
  injectToastr: () => ({ error: jest.fn() })
}))
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
const reference = {
  kind: 'pipeline_template',
  bindingId: 'one',
  version: 'one',
  digest: 'a'.repeat(64),
  contentDigest: 'b'.repeat(64),
  key: 'test'
}
describe('Pipeline workarea dialog', () => {
  let fixture: ComponentFixture<PipelineWorkareaDialogComponent>, component: PipelineWorkareaDialogComponent
  const api = { projects: jest.fn(), copy: jest.fn(), action: jest.fn() }
  const dialogRef = { close: jest.fn(), disableClose: false }
  const create = async (data: PipelineWorkareaDialogData) => {
    TestBed.overrideProvider(DIALOG_DATA, { useValue: data })
    fixture = TestBed.createComponent(PipelineWorkareaDialogComponent)
    component = fixture.componentInstance
    fixture.detectChanges()
    await settle()
    fixture.detectChanges()
  }
  beforeEach(async () => {
    jest.resetAllMocks()
    mockScope.set({ level: 'organization', organizationId: 'one' })
    api.projects.mockResolvedValue({
      projects: [{ id: 'p', name: 'Project', canManage: true, assistants: [{ id: 'a', name: 'Assistant' }] }],
      usages: []
    })
    api.action.mockResolvedValue({ status: 'pending' })
    await TestBed.configureTestingModule({
      imports: [PipelineWorkareaDialogComponent, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: PipelineTemplateManagementService, useValue: api },
        { provide: DialogRef, useValue: dialogRef },
        { provide: DIALOG_DATA, useValue: { mode: 'publish' } }
      ]
    }).compileComponents()
  })
  afterEach(() => fixture.destroy())
  it('keeps publication request controls collapsed until needed', async () => {
    await create({ mode: 'publish' })
    expect(fixture.nativeElement.textContent).toContain('XP.PipelineTemplates.PublishIntro')
    expect(fixture.nativeElement.querySelector('details').open).toBe(false)
    expect(api.action).not.toHaveBeenCalled()
  })
  it('copies the source version and does not expose publication controls', async () => {
    const item = { reference, enabled: true, declaration: { version: '1.0.0' } } as never
    await create({ mode: 'copy', item, title: 'Test' })
    expect(fixture.nativeElement.textContent).toContain('XP.PipelineTemplates.CopyNotice')
    expect(fixture.nativeElement.textContent).not.toContain('XP.PipelineTemplates.RequestAndReceipt')
    component.chooseProject('p')
    component.xpertId.set('a')
    await component.act('copy')
    expect(api.copy).toHaveBeenCalledWith({ reference, projectId: 'p', xpertId: 'a', directory: 'sops/custom' })
    expect(api.action).not.toHaveBeenCalled()
  })
  it('closes with the publication state so the opener can refresh packages', async () => {
    await create({ mode: 'publish' })
    component.chooseProject('p')
    component.xpertId.set('a')
    await component.act('publish')
    component.close()
    expect(dialogRef.close).toHaveBeenLastCalledWith(true)
  })
  it('preserves the publication request for receipt inspection and suppresses a prior scope result', async () => {
    await create({ mode: 'publish' })
    component.chooseProject('p')
    component.xpertId.set('a')
    const requestId = component.form.controls.requestId.value
    await component.act('publish')
    await component.act('publication')
    expect(api.action).toHaveBeenLastCalledWith('publication', { projectId: 'p', xpertId: 'a', requestId })
    let resolve!: (value: unknown) => void
    api.action.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    const pending = component.act('publication')
    mockScope.set({ level: 'organization', organizationId: 'two' })
    fixture.detectChanges()
    await settle()
    resolve({ scope: 'old' })
    await pending
    expect(component.result()).toBe('')
    expect(component.projectId()).toBe('')
    expect(dialogRef.close).toHaveBeenCalled()
  })
})
