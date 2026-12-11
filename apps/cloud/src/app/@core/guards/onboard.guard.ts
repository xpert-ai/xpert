import { HttpErrorResponse } from '@angular/common/http'
import { inject } from '@angular/core'
import { Router } from '@angular/router'
import { firstValueFrom } from 'rxjs'
import { TenantService } from '../services'
import { Store } from '../state'
import { OnboardingProgressService } from '../services/onboarding-progress.service'

export async function onboardGuard() {
  const tenants = inject(TenantService)
  const onboarding = inject(OnboardingProgressService)
  const store = inject(Store)
  const router = inject(Router)
  const result = await firstValueFrom(tenants.getOnboard())
  if (result.error) return router.createUrlTree(['/onboarding/unknown'])
  if (!result.tenant) return true
  if (!store.token) return router.createUrlTree(['/auth/login'], { queryParams: { returnUrl: '/onboarding' } })
  try {
    const { step } = await onboarding.restore()
    return router.createUrlTree([step === 'model' ? '/onboarding/models' : step === 'apps' ? '/onboarding/apps' : '/'])
  } catch (error) {
    // Existing non-administrators use the normal application; setup remains admin-only.
    return router.createUrlTree([
      error instanceof HttpErrorResponse && error.status === 403 ? '/' : '/onboarding/unknown'
    ])
  }
}
