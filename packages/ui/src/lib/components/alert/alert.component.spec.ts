import { Component } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideIcons } from '@ng-icons/core'
import { lucideInfo } from '@ng-icons/lucide'

import { ZardAlertComponent } from './alert.component'

@Component({
  imports: [ZardAlertComponent],
  template: `
    <ng-template #custom><span data-testid="custom-icon">!</span></ng-template>
    <z-alert zType="destructive" [zIcon]="custom" zTitle="Custom warning" />
  `
})
class CustomAlertHost {}

describe('ZardAlertComponent icons', () => {
  it('switches between the rounded default, a rounded override and a registered caller icon', () => {
    TestBed.configureTestingModule({ providers: [provideIcons({ lucideInfo })] })
    const fixture = TestBed.createComponent(ZardAlertComponent)
    fixture.componentRef.setInput('zType', 'destructive')
    fixture.componentRef.setInput('zTitle', 'Warning')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('hugeicons-icon svg')).not.toBeNull()

    fixture.componentRef.setInput('zIcon', 'huge-info')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelectorAll('hugeicons-icon svg')).toHaveLength(1)

    fixture.componentRef.setInput('zIcon', 'lucideInfo')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('ng-icon svg')).not.toBeNull()
    expect(fixture.nativeElement.querySelector('hugeicons-icon')).toBeNull()
    expect(fixture.nativeElement.textContent).toContain('Warning')

    fixture.componentRef.setInput('zIcon', undefined)
    fixture.componentRef.setInput('zType', 'default')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('[data-slot="alert-icon"]')).toBeNull()
  })

  it('preserves a caller template without adding a second default icon', () => {
    const fixture = TestBed.createComponent(CustomAlertHost)
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('[data-testid="custom-icon"]')?.textContent).toBe('!')
    expect(fixture.nativeElement.querySelector('z-icon, ng-icon')).toBeNull()
  })
})
