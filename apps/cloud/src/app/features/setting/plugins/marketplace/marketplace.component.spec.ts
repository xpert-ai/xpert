jest.mock('@cloud/app/@core', () => ({
  getErrorMessage: (error: unknown) => (typeof error === 'string' ? error : 'Request failed'),
  injectToastr: () => ({ error: jest.fn(), success: jest.fn() }),
  routeAnimations: []
}))

jest.mock('@cloud/app/@core/state', () => ({
  PluginAPIService: class {},
  injectActiveScope: jest.fn()
}))
jest.mock('@cloud/app/@shared/common', () => ({ XpSelectComponent: class {} }))
jest.mock('@cloud/app/@shared/i18n', () => ({ I18nService: class {} }))
jest.mock('../plugin/plugin.component', () => ({ SettingsPluginComponent: class {} }))

jest.mock('@xpert-ai/headless-ui', () => {
  const resource = jest.requireActual('../../../../../../../../packages/ui/src/lib/ui/compat/core/signal/resource')
  class TemplateStub {}
  return {
    myRxResource: resource.myRxResource,
    debouncedSignal: (value: unknown) => value,
    injectConfirmDelete: () => jest.fn(),
    OverlayAnimations: [],
    XpDialogFrameImports: [],
    ZardFormImports: [],
    ZardSelectImports: [],
    XpDialogActionGroupDirective: TemplateStub,
    XpDialogControlDirective: TemplateStub,
    XpSpinComponent: TemplateStub,
    ZardAlertComponent: TemplateStub,
    ZardBadgeComponent: TemplateStub,
    ZardButtonComponent: TemplateStub,
    ZardCheckboxComponent: TemplateStub,
    ZardEmptyComponent: TemplateStub,
    ZardIconComponent: TemplateStub,
    ZardInputDirective: TemplateStub,
    ZardLoaderComponent: TemplateStub,
    XpI18nPipe: class {
      transform(value: unknown) {
        return typeof value === 'string' ? value : ''
      }
    }
  }
})

import { Dialog } from '@angular/cdk/dialog'
import { HttpErrorResponse } from '@angular/common/http'
import { signal } from '@angular/core'
import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing'
import { injectActiveScope, PluginAPIService } from '@cloud/app/@core/state'
import { I18nService } from '@cloud/app/@shared/i18n'
import { PluginMarketplaceResponse, RequestScopeLevel } from '@xpert-ai/contracts'
import { Observable, of, throwError } from 'rxjs'
import { PluginsMarketplaceComponent } from './marketplace.component'

describe('public marketplace component recovery', () => {
  const emptyCatalog: PluginMarketplaceResponse = { updatedAt: null, total: 0, items: [], sources: [], errors: [] }
  const scope = signal<ReturnType<ReturnType<typeof injectActiveScope>>>({
    level: RequestScopeLevel.ORGANIZATION,
    tenantId: 'tenant-a',
    organizationId: 'org-a'
  })
  const api = {
    getPublicMarketplace: jest.fn<Observable<PluginMarketplaceResponse>, []>(),
    getMarketplace: jest.fn(() => of(emptyCatalog))
  }
  let fixture: ComponentFixture<PluginsMarketplaceComponent>

  beforeEach(async () => {
    jest.clearAllMocks()
    api.getPublicMarketplace.mockReset()
    api.getPublicMarketplace.mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 503 })))
    jest.mocked(injectActiveScope).mockReturnValue(scope)
    await TestBed.overrideComponent(PluginsMarketplaceComponent, {
      set: { imports: [], template: '', styles: [], animations: [] }
    })
      .configureTestingModule({
        imports: [PluginsMarketplaceComponent],
        providers: [
          { provide: PluginAPIService, useValue: api },
          { provide: Dialog, useValue: {} },
          { provide: I18nService, useValue: { instant: (key: string) => key } }
        ]
      })
      .compileComponents()
  })

  afterEach(() => fixture?.destroy())

  function mount() {
    fixture = TestBed.createComponent(PluginsMarketplaceComponent)
    fixture.componentRef.setInput('publicCatalog', true)
    fixture.detectChanges()
  }

  it('uses the HTTP status retained by the real resource and stops after two automatic retries', fakeAsync(() => {
    mount()
    expect(typeof fixture.componentInstance.error()).toBe('string')
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(1)
    tick(59_999)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(1)
    tick(1)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(2)
    tick(60_000)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(3)
    tick(120_000)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(3)
  }))

  it('recovers the displayed manifest after a transient failure', fakeAsync(() => {
    api.getPublicMarketplace.mockImplementationOnce(() => throwError(() => new HttpErrorResponse({ status: 0 })))
    api.getPublicMarketplace.mockReturnValueOnce(of(emptyCatalog))
    mount()
    tick(60_000)
    fixture.detectChanges()
    expect(fixture.componentInstance.manifest()).toEqual(emptyCatalog)
    expect(fixture.componentInstance.error()).toBeNull()
    tick(120_000)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(2)
  }))

  it('cancels the pending public retry when switching to management', fakeAsync(() => {
    mount()
    fixture.componentRef.setInput('publicCatalog', false)
    fixture.detectChanges()
    tick(120_000)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(1)
    expect(api.getMarketplace).toHaveBeenCalledTimes(1)
  }))

  it('cancels a pending retry when the component is destroyed', fakeAsync(() => {
    mount()
    fixture.destroy()
    tick(120_000)
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(1)
  }))

  it('runs the explicit retry immediately and replaces its old pending timer', fakeAsync(() => {
    mount()
    tick(30_000)
    fixture.componentInstance.reload()
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(2)
    tick(30_000)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(2)
    tick(30_000)
    fixture.detectChanges()
    expect(api.getPublicMarketplace).toHaveBeenCalledTimes(3)
    fixture.destroy()
  }))
})
