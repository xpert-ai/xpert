import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { XpertSkillInstallDialogComponent } from './install-dialog.component'

describe('XpertSkillInstallDialogComponent', () => {
  afterEach(() => TestBed.resetTestingModule())

  it('uses Project mode when opened for Project skill installation', () => {
    TestBed.configureTestingModule({
      imports: [XpertSkillInstallDialogComponent],
      providers: [
        { provide: DialogRef, useValue: { close: jest.fn() } },
        { provide: DIALOG_DATA, useValue: { scope: 'project' } }
      ]
    }).overrideComponent(XpertSkillInstallDialogComponent, { set: { imports: [], template: '' } })

    const component = TestBed.createComponent(XpertSkillInstallDialogComponent).componentInstance

    expect(component.isProject()).toBe(true)
    expect(component.workspaceId()).toBeNull()
  })
})
