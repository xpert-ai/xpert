import { Component } from '@angular/core'
import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { RouterTestingHarness } from '@angular/router/testing'
import { of } from 'rxjs'
import { TenantService, ToastrService } from '../../@core'
import { Store } from '../../@core/state'
import { OnboardingProgressService } from '../../@core/services/onboarding-progress.service'
import { onboardGuard } from '../../@core/guards/onboard.guard'
import { setupApplicationsGuard } from '../apps/setup-applications.guard'
import { SetupApplicationsService } from '../../@core/services/setup-applications.service'
import { onboardingModelGuard } from './onboarding-model.guard'

@Component({ standalone: true, template: 'Setup' })
class Page {}

describe('onboarding reload routing', () => {
  const onboarding = { restore: jest.fn() }
  const store = { token: 'authenticated', setOrganizationScope: jest.fn() }
  const tenants = { getOnboard: () => of({ tenant: { id: 'tenant' } }) }
  beforeEach(() => {
    store.token = 'authenticated'
    onboarding.restore.mockResolvedValue({ step: 'model' })
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'onboarding', component: Page, canActivate: [onboardGuard] },
          { path: 'onboarding/tenant', component: Page, canActivate: [onboardGuard] },
          { path: 'onboarding/models', component: Page, canActivate: [onboardingModelGuard] },
          { path: 'onboarding/apps', component: Page, canActivate: [setupApplicationsGuard] },
          { path: 'auth/login', component: Page },
          { path: '', component: Page },
          { path: 'onboarding/unknown', component: Page }
        ]),
        { provide: TenantService, useValue: tenants },
        { provide: Store, useValue: store },
        { provide: OnboardingProgressService, useValue: onboarding },
        { provide: SetupApplicationsService, useValue: { context: () => of({ organization: { id: 'default' } }) } },
        { provide: ToastrService, useValue: { error: jest.fn() } }
      ]
    })
  })
  it.each(['/onboarding', '/onboarding/tenant', '/onboarding/models', '/onboarding/apps'])(
    'restores an unfinished model step from %s',
    async (url) => {
      const harness = await RouterTestingHarness.create()
      await harness.navigateByUrl(url)
      expect(TestBed.inject(Router).url).toBe('/onboarding/models')
    }
  )
  it.each(['/onboarding', '/onboarding/tenant'])('resumes persisted application setup from %s', async (url) => {
    onboarding.restore.mockResolvedValue({ step: 'apps' })
    const harness = await RouterTestingHarness.create()
    await harness.navigateByUrl(url)
    expect(TestBed.inject(Router).url).toBe('/onboarding/apps')
  })
  it('allows revisiting configured models while retaining the application step', async () => {
    onboarding.restore.mockResolvedValue({ step: 'apps' })
    const harness = await RouterTestingHarness.create()
    await harness.navigateByUrl('/onboarding/models')
    expect(TestBed.inject(Router).url).toBe('/onboarding/models')
  })
  it('sends a signed-out administrator to login with a resume URL', async () => {
    store.token = ''
    const harness = await RouterTestingHarness.create()
    await harness.navigateByUrl('/onboarding')
    expect(TestBed.inject(Router).url).toBe('/auth/login?returnUrl=%2Fonboarding')
  })
  it('does not silently enter the organization when progress cannot be loaded', async () => {
    onboarding.restore.mockRejectedValue(new HttpErrorResponse({ status: 503 }))
    const harness = await RouterTestingHarness.create()
    await harness.navigateByUrl('/onboarding')
    expect(TestBed.inject(Router).url).toBe('/onboarding/unknown')
  })
})
