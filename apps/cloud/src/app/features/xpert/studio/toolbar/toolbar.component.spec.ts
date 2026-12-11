import { Component, signal, viewChild, TemplateRef } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'

jest.mock('../studio.component', () => ({ XpertStudioComponent: class {} }))
jest.mock('../domain', () => ({ XpertStudioApiService: class {} }))
jest.mock('../components', () => {
  const { Component } = jest.requireActual('@angular/core')
  @Component({ selector: 'xpert-studio-context-menu', template: '', exportAs: 'menuComponent' })
  class XpertStudioContextMenuComponent {}
  return { XpertStudioContextMenuComponent }
})

const { XpertStudioToolbarComponent } = require('./toolbar.component')
const { XpertStudioComponent } = require('../studio.component')
const { XpertStudioApiService } = require('../domain')
const { XpertStudioContextMenuComponent } = require('../components')

@Component({
  selector: 'xpert-studio-context-menu',
  template: '<ng-template #menu></ng-template>',
  exportAs: 'menuComponent'
})
class ContextMenuStub {
  readonly menu = viewChild.required<TemplateRef<unknown>>('menu')
  get template() {
    return this.menu()
  }
}

describe('Studio toolbar with Hugeicons', () => {
  it('preserves zoom, history availability and layout actions with SVG controls', async () => {
    const zoom = { getZoomValue: () => 1, zoomIn: jest.fn(), zoomOut: jest.fn() }
    const api = {
      historyHasPast: signal(false),
      historyHasFuture: signal(false),
      stateHistories: signal({ past: [], future: [] }),
      getHistoryCursor: () => 0,
      undo: jest.fn(),
      redo: jest.fn(),
      autoLayout: jest.fn()
    }
    await TestBed.configureTestingModule({
      imports: [XpertStudioToolbarComponent, TranslateModule.forRoot()],
      providers: [
        { provide: XpertStudioComponent, useValue: { fZoom: () => zoom } },
        { provide: XpertStudioApiService, useValue: api }
      ]
    })
      .overrideComponent(XpertStudioToolbarComponent, {
        remove: { imports: [XpertStudioContextMenuComponent] },
        add: { imports: [ContextMenuStub] }
      })
      .compileComponents()
    const fixture = TestBed.createComponent(XpertStudioToolbarComponent)
    fixture.detectChanges()
    const host: HTMLElement = fixture.nativeElement
    expect(host.querySelectorAll('hugeicons-icon svg')).toHaveLength(7)
    expect(host.querySelector('i, lucide-angular')).toBeNull()
    const control = (name: string) =>
      host.querySelector(`z-icon[zType="huge-${name}"]`)!.parentElement as HTMLButtonElement
    control('zoom-in').click()
    control('zoom-out').click()
    expect(zoom.zoomIn).toHaveBeenCalledTimes(1)
    expect(zoom.zoomOut).toHaveBeenCalledTimes(1)
    expect(control('undo').disabled).toBe(true)
    expect(control('redo').disabled).toBe(true)
    control('undo').click()
    expect(api.undo).not.toHaveBeenCalled()
    api.historyHasPast.set(true)
    api.historyHasFuture.set(true)
    fixture.detectChanges()
    control('undo').click()
    control('redo').click()
    control('network').click()
    expect(api.undo).toHaveBeenCalledTimes(1)
    expect(api.redo).toHaveBeenCalledTimes(1)
    expect(api.autoLayout).toHaveBeenCalledTimes(1)
  })
})
