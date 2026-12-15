import { applicationSetupTarget } from '../../@core/routing/application-setup-target'
import { inject } from '@angular/core'
import { CanActivateFn, Router } from '@angular/router'
import { firstValueFrom } from 'rxjs'
import { Store } from '../../@core/state'
import { SetupApplicationsService } from '../../@core/services/setup-applications.service'
import { getErrorMessage, ToastrService } from '../../@core'

/** Re-enter the persisted default organization even after a reload in another scope. */
import { OnboardingProgressService } from '../../@core/services/onboarding-progress.service'

export const setupApplicationsGuard: CanActivateFn = async (route) => {
  const api = inject(SetupApplicationsService)
  const progress = inject(OnboardingProgressService)
  const router = inject(Router)
  const store = inject(Store)
  const toastr = inject(ToastrService)
  try {
    if (route.queryParamMap.get('returnTo') !== 'bosi') {
      const { step } = await progress.restore()
      if (step === 'model') {
        const returnUrl = applicationSetupTarget(route.queryParamMap.get('returnUrl'))
        return router.createUrlTree(['/onboarding/models'], { queryParams: returnUrl ? { returnUrl } : undefined })
      }
    }
    const { organization } = await firstValueFrom(api.context())
    store.setOrganizationScope(organization)
    return true
  } catch (error) {
    toastr.error(getErrorMessage(error))
    return false
  }
}
