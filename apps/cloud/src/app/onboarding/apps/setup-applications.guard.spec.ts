import { OnboardingProgressService } from '../../@core/services/onboarding-progress.service'
import { Component } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { of, throwError } from 'rxjs'
import { SetupApplicationsService } from '../../@core/services/setup-applications.service'
import { Store } from '../../@core/state'
import { ToastrService } from '../../@core'
import { setupApplicationsGuard } from './setup-applications.guard'

@Component({ standalone: true, template: 'Applications' })
class SetupPage {}

describe('default organization onboarding guard', () => {
  const organization = { id: 'default-organization', tenantId: 'tenant', isDefault: true, name: 'Default' }
  const api = { context: jest.fn() }
  const store = { setOrganizationScope: jest.fn() }
  const toastr = { error: jest.fn() }
  beforeEach(() => {
    jest.clearAllMocks()
    api.context.mockReturnValue(of({ organization }))
    TestBed.configureTestingModule({
      providers: [
        {
          provide: OnboardingProgressService,
          useValue: {
            restore: jest.fn().mockResolvedValue({ step: 'apps' }),
            finish: jest.fn().mockResolvedValue({ step: 'complete' })
          }
        },
        provideRouter([{ path: 'onboarding/apps', canActivate: [setupApplicationsGuard], component: SetupPage }]),
        { provide: SetupApplicationsService, useValue: api },
        { provide: Store, useValue: store },
        { provide: ToastrService, useValue: toastr }
      ]
    })
  })
  it('restores the server-resolved default organization before rendering the setup page', async () => {
    const harness = await RouterTestingHarness.create()
    await harness.navigateByUrl('/onboarding/apps', SetupPage)
    expect(store.setOrganizationScope).toHaveBeenCalledWith(organization)
    expect(harness.routeNativeElement?.textContent).toContain('Applications')
  })
  it('blocks setup when default organization access cannot be established', async () => {
    api.context.mockReturnValue(throwError(() => new Error('Default organization unavailable')))
    const harness = await RouterTestingHarness.create()
    await harness.navigateByUrl('/onboarding/apps')
    expect(store.setOrganizationScope).not.toHaveBeenCalled()
    expect(harness.routeNativeElement).toBeNull()
    expect(toastr.error).toHaveBeenCalledWith('Default organization unavailable')
  })
})
