import { inject } from '@angular/core'
import { CanActivateFn, Router } from '@angular/router'
import { OnboardingProgressService } from '../../@core/services/onboarding-progress.service'
import { getErrorMessage, ToastrService } from '../../@core'

export const onboardingModelGuard: CanActivateFn = async () => {
  const onboarding = inject(OnboardingProgressService)
  const router = inject(Router)
  const toastr = inject(ToastrService)
  try {
    const { step } = await onboarding.restore()
    return step === 'model' || step === 'apps' ? true : router.createUrlTree(['/'])
  } catch (error) {
    toastr.error(getErrorMessage(error))
    return false
  }
}
