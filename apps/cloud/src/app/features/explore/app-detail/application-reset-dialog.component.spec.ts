import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { HttpErrorResponse } from '@angular/common/http'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { NoopAnimationsModule } from '@angular/platform-browser/animations'
import { TranslateModule } from '@ngx-translate/core'
import { of, Subject, throwError } from 'rxjs'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { ApplicationResetDialogComponent } from './application-reset-dialog.component'

describe('Application reset confirmation', () => {
  const target = { pluginName: 'example', appName: 'orders', installationScope: 'personal' }
  const impact = {
    workspaceName: 'Orders',
    version: 'reviewed',
    resources: { conversations: 4, documents: 3 },
    business: { retained: true }
  }
  const api = { previewReset: jest.fn(), resetApplication: jest.fn(), discardConfiguration: jest.fn() }
  const scope = { key: signal('org') }
  const dialog = { close: jest.fn() }
  beforeEach(() => {
    jest.resetAllMocks()
    scope.key.set('org')
    api.previewReset.mockReturnValue(of(impact))
    api.resetApplication.mockReturnValue(of({ outcome: 'archived' }))
    api.discardConfiguration.mockReturnValue(of({}))
  })

  async function render(discard = false) {
    TestBed.configureTestingModule({
      imports: [ApplicationResetDialogComponent, TranslateModule.forRoot(), NoopAnimationsModule],
      providers: [
        { provide: ApplicationScopeService, useValue: scope },
        { provide: PluginApplicationService, useValue: api },
        { provide: DialogRef, useValue: dialog },
        {
          provide: DIALOG_DATA,
          useValue: {
            name: 'Orders',
            organization: 'North',
            scopeLabel: 'Personal',
            key: 'org',
            target,
            discard,
            canUpdate: !discard
          }
        }
      ]
    })
    const fixture = TestBed.createComponent(ApplicationResetDialogComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    return { view: fixture.componentInstance, fixture }
  }
  it('renders the warning, requires an exact name, and submits only the reviewed target once', async () => {
    const reply = new Subject()
    api.resetApplication.mockReturnValue(reply)
    const { view, fixture } = await render()
    expect(fixture.nativeElement.textContent).toContain('XP.Explore.Lifecycle.Cascade')
    expect(api.previewReset).toHaveBeenCalledWith(target)
    view.confirmation.set('orders')
    await view.confirm()
    expect(api.resetApplication).not.toHaveBeenCalled()
    view.confirmation.set('Orders')
    await view.confirm()
    expect(api.resetApplication).not.toHaveBeenCalled()
    expect(fixture.nativeElement.textContent).toContain('XP.Explore.Lifecycle.Disconnect')
    view.acknowledgeArchive.set(true)
    const submitted = view.confirm()
    await view.confirm()
    expect(api.resetApplication).toHaveBeenCalledTimes(1)
    expect(api.resetApplication).toHaveBeenCalledWith(target, 'reviewed', true)
    reply.next({ outcome: 'archived' })
    await submitted
    expect(dialog.close).toHaveBeenCalledWith('archived')
  })
  it('lets users return to the update action without resetting', async () => {
    const { view } = await render()
    view.goToUpdate()
    expect(dialog.close).toHaveBeenCalledWith('upgrade')
    expect(api.resetApplication).not.toHaveBeenCalled()
  })
  it('only requires a name for unused installations', async () => {
    api.previewReset.mockReturnValue(of({ ...impact, business: { retained: false } }))
    api.resetApplication.mockReturnValue(of({ outcome: 'deleted' }))
    const { view, fixture } = await render()
    expect(fixture.nativeElement.querySelector('z-checkbox')).toBeNull()
    view.confirmation.set('Orders')
    await view.confirm()
    expect(api.resetApplication).toHaveBeenCalledWith(target, 'reviewed', false)
  })
  it('cancels on scope change and refuses a late confirmation', async () => {
    const { view, fixture } = await render()
    view.confirmation.set('Orders')
    scope.key.set('another')
    await view.confirm()
    fixture.detectChanges()
    expect(dialog.close).toHaveBeenCalled()
    expect(api.resetApplication).not.toHaveBeenCalled()
  })
  it('shows blockers without an input and never submits a blocked reset', async () => {
    api.previewReset.mockReturnValue(of({ ...impact, version: null, occupyingProjects: 1 }))
    const { view, fixture } = await render()
    expect(fixture.nativeElement.textContent).toContain('XP.Explore.Lifecycle.Blocked')
    expect(fixture.nativeElement.querySelector('input')).toBeNull()
    view.confirmation.set('Orders')
    await view.confirm()
    expect(api.resetApplication).not.toHaveBeenCalled()
  })
  it.each([
    [409, 'Changed'],
    [0, 'Unknown'],
    [403, 'Denied']
  ])('refreshes after HTTP %s without replaying the request', async (status, reason) => {
    api.resetApplication.mockReturnValue(throwError(() => new HttpErrorResponse({ status: Number(status) })))
    const { view } = await render()
    view.acknowledgeArchive.set(true)
    view.confirmation.set('Orders')
    await view.confirm()
    expect(view.confirmation()).toBe('')
    expect(view.error()).toBe('XP.Explore.Lifecycle.' + reason)
    view.confirmation.set('Orders')
    await view.confirm()
    expect(api.resetApplication).toHaveBeenCalledTimes(1)
    view.close()
    expect(dialog.close).toHaveBeenCalledWith('refresh')
  })
  it('keeps discarding configuration separate from reset', async () => {
    const { view } = await render(true)
    view.confirmation.set('Orders')
    await view.confirm()
    expect(api.discardConfiguration).toHaveBeenCalledWith(target)
    expect(api.previewReset).not.toHaveBeenCalled()
    expect(api.resetApplication).not.toHaveBeenCalled()
  })
})
