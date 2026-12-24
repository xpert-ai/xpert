import { DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { ApplicationProjectDialogComponent } from './application-project-dialog.component'

describe('ApplicationProjectDialogComponent', () => {
  it('asks only for the project name and returns a valid, trimmed name', async () => {
    const close = jest.fn()
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ApplicationProjectDialogComponent],
      providers: [{ provide: DialogRef, useValue: { close } }]
    }).compileComponents()
    const fixture = TestBed.createComponent(ApplicationProjectDialogComponent)
    fixture.detectChanges()
    const element: HTMLElement = fixture.nativeElement
    expect(element.querySelectorAll('input')).toHaveLength(1)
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
    expect(close).toHaveBeenCalledWith('New project')
  })
})
