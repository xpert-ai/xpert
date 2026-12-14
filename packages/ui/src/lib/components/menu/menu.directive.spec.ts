import { OverlayContainer } from '@angular/cdk/overlay'
import { Component } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'

import { ZardMenuImports } from './menu.imports'
import { ZardMenuDirective } from './menu.directive'

@Component({
  standalone: true,
  imports: [...ZardMenuImports],
  template: `
    <button
      type="button"
      data-testid="root-trigger"
      z-menu
      [zMenuTriggerFor]="menu"
      [zMenuTriggerData]="{ label: itemLabel }"
    >
      Open
    </button>

    <ng-template #menu let-label="label">
      <div z-menu-content>
        <button type="button" z-menu-item [zType]="variant" [zDisabled]="disabled" data-testid="label-item">
          {{ label }}
        </button>
        <button type="button" z-menu-item z-menu [zMenuTriggerFor]="submenu" data-testid="submenu-trigger">More</button>
      </div>
    </ng-template>

    <ng-template #submenu>
      <div z-menu-content>
        <button type="button" z-menu-item data-testid="submenu-item">Nested Item</button>
      </div>
    </ng-template>
  `
})
class HostComponent {
  itemLabel = 'Dynamic Item'
  variant: 'default' | 'destructive' = 'default'
  disabled = false
}

describe('ZardMenuDirective', () => {
  async function createHost() {
    const fixture = await TestBed.configureTestingModule({
      imports: [HostComponent]
    }).createComponent(HostComponent)

    fixture.detectChanges()

    const overlayContainer = TestBed.inject(OverlayContainer)
    const trigger = fixture.debugElement.query(By.directive(ZardMenuDirective)).injector.get(ZardMenuDirective)

    return {
      fixture,
      overlayContainer,
      trigger,
      triggerButton: fixture.nativeElement.querySelector('[data-testid="root-trigger"]') as HTMLButtonElement
    }
  }

  it('exposes trigger data to the template context', async () => {
    const { fixture, overlayContainer, triggerButton } = await createHost()

    triggerButton.click()
    fixture.detectChanges()
    await fixture.whenStable()

    expect(overlayContainer.getContainerElement().textContent).toContain('Dynamic Item')
  })

  it('exposes the current action, highlight and disabled states to overlay styles', async () => {
    const { fixture, overlayContainer, triggerButton } = await createHost()
    fixture.componentInstance.variant = 'destructive'
    triggerButton.click()
    fixture.detectChanges()
    await fixture.whenStable()

    const item = overlayContainer.getContainerElement().querySelector<HTMLButtonElement>('[data-testid="label-item"]')!
    expect(item.dataset.variant).toBe('destructive')
    item.focus()
    fixture.detectChanges()
    expect(item.hasAttribute('data-highlighted')).toBe(true)

    item.blur()
    fixture.componentInstance.variant = 'default'
    fixture.componentInstance.disabled = true
    fixture.detectChanges()
    await fixture.whenStable()
    item.focus()
    fixture.detectChanges()
    expect(item.dataset.variant).toBe('default')
    expect(item.hasAttribute('data-disabled')).toBe(true)
    expect(item.hasAttribute('data-highlighted')).toBe(false)
  })

  it('uses updated trigger data when reopening a cached menu', async () => {
    const { fixture, overlayContainer, trigger, triggerButton } = await createHost()

    triggerButton.click()
    fixture.detectChanges()
    await fixture.whenStable()
    trigger.close()

    fixture.componentInstance.itemLabel = 'Updated Item'
    fixture.detectChanges()
    await fixture.whenStable()
    triggerButton.click()
    fixture.detectChanges()
    await fixture.whenStable()

    expect(overlayContainer.getContainerElement().textContent).toContain('Updated Item')
    expect(overlayContainer.getContainerElement().textContent).not.toContain('Dynamic Item')
  })

  it('updates the context while a menu remains open', async () => {
    const { fixture, overlayContainer, trigger, triggerButton } = await createHost()

    triggerButton.click()
    fixture.detectChanges()
    await fixture.whenStable()

    fixture.componentInstance.itemLabel = 'Updated Item'
    fixture.detectChanges()
    await fixture.whenStable()

    expect(trigger.menuOpen).toBe(true)
    expect(overlayContainer.getContainerElement().textContent).toContain('Updated Item')
  })

  it('reflects open and close state through the exported trigger API', async () => {
    const { fixture, trigger, triggerButton } = await createHost()

    expect(trigger.menuOpen).toBe(false)

    triggerButton.click()
    fixture.detectChanges()
    await fixture.whenStable()

    expect(trigger.menuOpen).toBe(true)

    trigger.close()
    fixture.detectChanges()
    await fixture.whenStable()

    expect(trigger.menuOpen).toBe(false)
  })

  it('opens nested submenu content from a z-menu-item trigger', async () => {
    const { fixture, overlayContainer, triggerButton } = await createHost()

    triggerButton.click()
    fixture.detectChanges()
    await fixture.whenStable()

    const submenuTrigger = overlayContainer
      .getContainerElement()
      .querySelector('[data-testid="submenu-trigger"]') as HTMLButtonElement

    submenuTrigger.click()
    fixture.detectChanges()
    await fixture.whenStable()

    expect(overlayContainer.getContainerElement().textContent).toContain('Nested Item')
  })
})
