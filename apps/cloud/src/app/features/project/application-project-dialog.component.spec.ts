import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { ApplicationProjectDialogComponent } from './application-project-dialog.component'

import { projectTeam } from '../../../../../../libs/utils/application-project-team'

describe('ApplicationProjectDialogComponent', () => {
  it('keeps the entry and its dependencies, and releases optional dependencies with the last selected root', () => {
    const data = {
      assistants: [
        { id: 'entry', name: 'Entry', requires: ['base'] },
        { id: 'base', name: 'Base' },
        { id: 'audit', name: 'Audit', requires: ['detail'] },
        { id: 'detail', name: 'Detail', requires: ['base'] }
      ]
    }
    const initial = projectTeam(data, 'entry', [])
    expect(initial.ids).toEqual(['entry', 'base'])
    const selected = projectTeam(data, 'entry', initial.change(['audit'], true))
    expect(selected.ids).toEqual(['entry', 'base', 'audit', 'detail'])
    expect(selected.assistants.map((item) => item.locked)).toEqual([true, true, false, true])
    expect(projectTeam(data, 'entry', selected.change(['entry', 'audit'], false)).ids).toEqual(initial.ids)
  })

  it('selects appointed experts, keeps the entry and validates the trimmed name', async () => {
    const close = jest.fn()
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ApplicationProjectDialogComponent],
      providers: [
        { provide: DialogRef, useValue: { close } },
        {
          provide: DIALOG_DATA,
          useValue: {
            entry: 'entry',
            assistants: ['entry', 'a', 'b', 'free'].map((id) => ({ id, name: id })),
            roles: [
              { key: 'hire', title: 'Hiring', xpertIds: ['a', 'b'] },
              { key: 'audit', title: 'Audit', xpertIds: [] }
            ]
          }
        }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(ApplicationProjectDialogComponent)
    fixture.detectChanges()
    const element: HTMLElement = fixture.nativeElement
    await fixture.whenStable()
    fixture.detectChanges()
    const boxes = element.querySelectorAll<HTMLInputElement>('input[type=checkbox]')
    expect(boxes).toHaveLength(6)
    expect(boxes[0].checked).toBe(true)
    expect(boxes[1].disabled).toBe(true)
    expect(boxes[2].disabled).toBe(true)
    boxes[0].click()
    fixture.detectChanges()
    expect(fixture.componentInstance.team().ids).toEqual(['entry', 'free'])
    await fixture.whenStable()
    fixture.detectChanges()
    boxes[3].click()
    fixture.detectChanges()
    expect(fixture.componentInstance.team().roles[0].mixed).toBe(true)
    expect(element.querySelector('select')).toBeNull()
    expect(element.querySelector('ul, [xpDialogDescription]')).toBeNull()
    const submit = (value: string) => {
      const input = element.querySelector('input')!
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
      fixture.detectChanges()
      element.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    }
    for (const value of ['', '  ', 'x'.repeat(121)]) submit(value)
    expect(close).not.toHaveBeenCalled()
    submit('  New project  ')
    expect(close).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledWith({ name: 'New project', xpertIds: ['entry', 'a', 'free'] })
  })
})
