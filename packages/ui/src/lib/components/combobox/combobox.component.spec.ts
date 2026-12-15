import { OverlayContainer } from '@angular/cdk/overlay'
import { CommonModule } from '@angular/common'
import { Component } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'

import { ZardComboboxComponent, ZardComboboxOptionTemplateDirective } from './combobox.component'

@Component({
  standalone: true,
  imports: [CommonModule, ZardComboboxComponent, ZardComboboxOptionTemplateDirective],
  template: `
    <z-combobox [value]="'alpha'" [options]="options">
      <ng-template zComboboxOption let-option>
        <div class="option-shell flex min-w-0 flex-1 flex-col gap-1">
          <span class="option-label">{{ option.label }}</span>
          @if (option.data?.description) {
            <span class="option-description">{{ option.data?.description }}</span>
          }
        </div>
      </ng-template>
    </z-combobox>
  `
})
class ComboboxProjectionHostComponent {
  readonly options = [
    {
      value: 'alpha',
      label: 'Alpha',
      command: 'Alpha first option',
      data: {
        description: 'First option description'
      }
    }
  ]
}

describe('ZardComboboxComponent', () => {
  it('renders rounded controls alongside caller-provided icons without changing selection', async () => {
    const fixture = TestBed.createComponent(ZardComboboxComponent)
    const overlayContainer = TestBed.inject(OverlayContainer)
    fixture.componentRef.setInput('options', [
      { value: 'alpha', label: 'Alpha', icon: 'huge-bot' },
      { value: 'beta', label: 'Beta', icon: 'lucideCheck' }
    ])
    fixture.componentRef.setInput('value', 'alpha')
    fixture.detectChanges()
    fixture.componentInstance.popoverDirective().show()
    fixture.detectChanges()
    await fixture.whenStable()

    const options = overlayContainer.getContainerElement().querySelectorAll('z-command-option')
    expect(options[0].querySelectorAll('hugeicons-icon svg')).toHaveLength(2)
    expect(options[1].querySelector('ng-icon svg')).not.toBeNull()
    expect(options[0].getAttribute('aria-selected')).toBe('true')
    expect(options[1].getAttribute('aria-selected')).toBe('false')
    expect(fixture.nativeElement.querySelector('hugeicons-icon svg')).not.toBeNull()
    fixture.destroy()
  })

  it.each([true, false])('respects zClearable=%s when selecting the current form value', (clearable) => {
    const fixture = TestBed.configureTestingModule({ imports: [ZardComboboxComponent] }).createComponent(
      ZardComboboxComponent
    )
    fixture.componentRef.setInput('zClearable', clearable)
    fixture.componentRef.setInput('options', [{ value: 'alpha', label: 'Alpha' }])
    const change = jest.fn()
    fixture.componentInstance.registerOnChange(change)
    fixture.componentInstance.writeValue('alpha')
    fixture.detectChanges()
    fixture.componentInstance.handleSelect({ value: 'alpha', label: 'Alpha' })
    expect(change).toHaveBeenCalledWith(clearable ? null : 'alpha')
    fixture.destroy()
  })

  it('honors an explicit null after the parent clears a previously selected value', () => {
    const fixture = TestBed.configureTestingModule({ imports: [ZardComboboxComponent] }).createComponent(
      ZardComboboxComponent
    )
    fixture.componentRef.setInput('options', [{ value: 'alpha', label: 'Alpha' }])
    fixture.componentRef.setInput('placeholder', 'All sources')
    fixture.componentRef.setInput('value', null)
    fixture.detectChanges()

    fixture.componentInstance.handleSelect({ value: 'alpha', label: 'Alpha' })
    fixture.componentRef.setInput('value', 'alpha')
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('Alpha')

    fixture.componentRef.setInput('value', null)
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('All sources')
    expect(fixture.nativeElement.textContent).not.toContain('Alpha')
    fixture.destroy()
  })

  it('continues to support form writes and clearing when the value input is omitted', () => {
    const fixture = TestBed.configureTestingModule({ imports: [ZardComboboxComponent] }).createComponent(
      ZardComboboxComponent
    )
    fixture.componentRef.setInput('options', [{ value: 'alpha', label: 'Alpha' }])
    fixture.componentRef.setInput('placeholder', 'All sources')
    fixture.detectChanges()
    fixture.componentInstance.writeValue('alpha')
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('Alpha')
    fixture.componentInstance.writeValue(null)
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('All sources')
    fixture.destroy()
  })

  it('matches the dropdown to the actual trigger width, including after the layout changes', async () => {
    const fixture = TestBed.configureTestingModule({
      imports: [ComboboxProjectionHostComponent]
    }).createComponent(ComboboxProjectionHostComponent)
    const overlayContainer = TestBed.inject(OverlayContainer)
    fixture.detectChanges()
    const combobox = fixture.debugElement.query(By.directive(ZardComboboxComponent))
      .componentInstance as ZardComboboxComponent
    const trigger = combobox.buttonRef().nativeElement as HTMLButtonElement
    const bounds = jest.spyOn(trigger, 'getBoundingClientRect')
    bounds.mockReturnValue(new DOMRect(40, 80, 512, 32))

    combobox.popoverDirective().show()
    fixture.detectChanges()
    await fixture.whenStable()
    const pane = overlayContainer.getContainerElement().querySelector('.cdk-overlay-pane') as HTMLElement
    expect(pane.style.width).toBe('512px')

    combobox.popoverDirective().hide()
    bounds.mockReturnValue(new DOMRect(16, 80, 280, 32))
    combobox.popoverDirective().show()
    fixture.detectChanges()
    await fixture.whenStable()
    expect(pane.style.width).toBe('280px')
    fixture.destroy()
    expect(overlayContainer.getContainerElement().querySelector('.cdk-overlay-pane')).toBeNull()
  })

  it('renders projected option content inside command options', async () => {
    const fixture = TestBed.configureTestingModule({
      imports: [ComboboxProjectionHostComponent]
    }).createComponent(ComboboxProjectionHostComponent)
    const overlayContainer = TestBed.inject(OverlayContainer)

    fixture.detectChanges()

    const combobox = fixture.debugElement.query(By.directive(ZardComboboxComponent))
      .componentInstance as ZardComboboxComponent

    combobox.popoverDirective().show()
    fixture.detectChanges()
    await fixture.whenStable()

    const overlayElement = overlayContainer.getContainerElement()
    const description = overlayElement.querySelector('.option-description') as HTMLElement | null

    expect(description?.textContent).toContain('First option description')
  })

  it('keeps the popover border and removes the nested command border', async () => {
    const fixture = TestBed.configureTestingModule({
      imports: [ComboboxProjectionHostComponent]
    }).createComponent(ComboboxProjectionHostComponent)
    const overlayContainer = TestBed.inject(OverlayContainer)

    fixture.detectChanges()

    const combobox = fixture.debugElement.query(By.directive(ZardComboboxComponent))
      .componentInstance as ZardComboboxComponent

    combobox.popoverDirective().show()
    fixture.detectChanges()
    await fixture.whenStable()

    const overlayElement = overlayContainer.getContainerElement()
    const popoverPanel = overlayElement.querySelector('z-popover')
    const commandPanel = overlayElement.querySelector('z-command > div')

    expect(popoverPanel?.classList.contains('border')).toBe(true)
    expect(commandPanel?.classList.contains('border')).toBe(false)
    expect(commandPanel?.classList.contains('shadow-md')).toBe(false)
  })
})
