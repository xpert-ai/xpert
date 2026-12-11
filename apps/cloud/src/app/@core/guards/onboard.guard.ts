import { HttpErrorResponse } from '@angular/common/http'
import { inject } from '@angular/core'
import { ActivatedRouteSnapshot, Router } from '@angular/router'
import { firstValueFrom } from 'rxjs'
import { applicationSetupTarget } from '../routing/application-setup-target'
import { TenantService } from '../services'
import { Store } from '../state'
import { OnboardingProgressService } from '../services/onboarding-progress.service'

export async function onboardGuard(route?: ActivatedRouteSnapshot) {
  const tenants = inject(TenantService)
  const onboarding = inject(OnboardingProgressService)
  const store = inject(Store)
  const router = inject(Router)
  const target = applicationSetupTarget(route?.queryParamMap.get('returnUrl'))
  const queryParams = target ? { returnUrl: target } : undefined
  const result = await firstValueFrom(tenants.getOnboard())
  if (result.error) return router.createUrlTree(['/onboarding/unknown'])
  if (!result.tenant) return true
  if (!store.token) {
    const returnUrl = router.createUrlTree(['/onboarding'], { queryParams }).toString()
    return router.createUrlTree(['/auth/login'], { queryParams: { returnUrl } })
  }
  try {
    const { step } = await onboarding.restore()
    if (step === 'model' || step === 'apps') {
      return router.createUrlTree([step === 'model' ? '/onboarding/models' : '/onboarding/apps'], { queryParams })
    }
    return router.parseUrl(target ?? '/')
  } catch (error) {
    // Existing non-administrators use the normal application; setup remains admin-only.
    return router.parseUrl(
      error instanceof HttpErrorResponse && error.status === 403 ? (target ?? '/') : '/onboarding/unknown'
    )
  }
}
