jest.mock('../../../@core', () => ({
  Store: class Store {},
  ScopeService: class ScopeService {},
  OrganizationsService: class OrganizationsService {},
  PermissionsEnum: { ALL_ORG_EDIT: 'ALL_ORG_EDIT' },
  RequestScopeLevel: { TENANT: 'tenant', ORGANIZATION: 'organization' },
  getErrorMessage: (error: Error) => error.message
}))

jest.mock('../../../@theme/header/organization-selector/organization-selector.component', () => {
  const { Component, Input } = jest.requireActual('@angular/core')
  @Component({ standalone: true, selector: 'xp-organization-selector', template: '' })
  class OrganizationSelectorComponent {
    @Input() variant = 'breadcrumb'
  }
  return { OrganizationSelectorComponent }
})

jest.mock('../../setting/organizations/organization-mutation/organization-mutation.component', () => {
  const { Component } = jest.requireActual('@angular/core')
  @Component({ standalone: true, template: '' })
  class OrganizationMutationComponent {}
  return { OrganizationMutationComponent }
})

import { Dialog } from '@angular/cdk/dialog'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { of, Subject, throwError } from 'rxjs'
import { OrganizationsService, RequestScopeLevel, ScopeService, Store } from '../../../@core'
import { ClawXpertOrganizationPromptComponent } from './clawxpert-organization-prompt.component'

describe('ClawXpertOrganizationPromptComponent', () => {
  async function setup(canCreate = true) {
    const store = {
      userId: 'user-1',
      user: { tenantId: 'tenant-1' },
      userRolePermissions$: of([]),
      hasPermission: jest.fn(() => canCreate)
    }
    const scope = {
      activeScope: signal({ level: RequestScopeLevel.TENANT }),
      switchToOrganization: jest.fn().mockResolvedValue(true)
    }
    const form = { name: 'New organization' }
    const organization = { ...form, id: 'org-new' }
    const dialog = { open: jest.fn(() => ({ closed: of(form), close: jest.fn() })) }
    const organizations = { create: jest.fn(() => of(organization)) }
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ClawXpertOrganizationPromptComponent],
      providers: [
        { provide: Store, useValue: store },
        { provide: ScopeService, useValue: scope },
        { provide: Dialog, useValue: dialog },
        { provide: OrganizationsService, useValue: organizations }
      ]
    }).compileComponents()
    const fixture = TestBed.createComponent(ClawXpertOrganizationPromptComponent)
    fixture.detectChanges()
    return { fixture, store, scope, dialog, organizations, organization, form }
  }

  afterEach(() => TestBed.resetTestingModule())

  it('offers the existing selector and administrator invitation guidance without create permission', async () => {
    const { fixture, dialog, organizations } = await setup(false)
    expect(fixture.nativeElement.querySelector('xp-organization-selector')).not.toBeNull()
    expect(fixture.nativeElement.textContent).toContain('XP.Chat.ClawXpert.JoinOrganizationHint')
    expect(fixture.nativeElement.textContent).not.toContain('XP.Chat.ClawXpert.CreateOrganizationHint')
    await fixture.componentInstance.createOrganization()
    expect(dialog.open).not.toHaveBeenCalled()
    expect(organizations.create).not.toHaveBeenCalled()
  })

  it('creates through the existing form and explicitly selects the returned organization', async () => {
    const { fixture, scope, organizations, organization, form } = await setup()
    await fixture.componentInstance.createOrganization()
    expect(organizations.create).toHaveBeenCalledWith(form)
    expect(scope.switchToOrganization).toHaveBeenCalledWith(organization)
    expect(fixture.componentInstance.creatingOrganization()).toBe(false)
  })

  it('does not create when the form is cancelled', async () => {
    const { fixture, dialog, organizations, scope } = await setup()
    dialog.open.mockReturnValue({ closed: of(undefined), close: jest.fn() })
    await fixture.componentInstance.createOrganization()
    expect(organizations.create).not.toHaveBeenCalled()
    expect(scope.switchToOrganization).not.toHaveBeenCalled()
  })

  it('shows creation errors in the prompt and allows a subsequent attempt', async () => {
    const { fixture, organizations, scope } = await setup()
    organizations.create.mockReturnValue(throwError(() => new Error('Creation rejected')))
    await fixture.componentInstance.createOrganization()
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Creation rejected')
    expect(fixture.componentInstance.creatingOrganization()).toBe(false)
    expect(scope.switchToOrganization).not.toHaveBeenCalled()
  })

  it('does not submit a form after the user changes scope', async () => {
    const { fixture, dialog, organizations, scope, form } = await setup()
    const closed = new Subject<typeof form>()
    dialog.open.mockReturnValue({ closed, close: jest.fn() })
    const pending = fixture.componentInstance.createOrganization()
    await fixture.whenStable()
    scope.activeScope.set({ level: RequestScopeLevel.ORGANIZATION })
    closed.next(form)
    await pending
    expect(organizations.create).not.toHaveBeenCalled()
  })

  it('emits cancellation when the exit action is clicked', async () => {
    const { fixture } = await setup(false)
    const cancelled = jest.fn()
    fixture.componentInstance.cancelled.subscribe(cancelled)
    fixture.nativeElement.querySelector('button').click()
    expect(cancelled).toHaveBeenCalledTimes(1)
  })
})
