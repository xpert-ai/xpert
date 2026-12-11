import { applicationSetupTarget } from '../../@core/routing/application-setup-target'
import { inject } from '@angular/core'
import { CanActivateFn, Router } from '@angular/router'
import { OnboardingProgressService } from '../../@core/services/onboarding-progress.service'
import { getErrorMessage, ToastrService } from '../../@core'

export const onboardingModelGuard: CanActivateFn = async (route) => {
  const onboarding = inject(OnboardingProgressService)
  const router = inject(Router)
  const toastr = inject(ToastrService)
  try {
    const { step } = await onboarding.restore()
    return step === 'model' || step === 'apps'
      ? true
      : router.parseUrl(applicationSetupTarget(route.queryParamMap.get('returnUrl')) ?? '/')
  } catch (error) {
    toastr.error(getErrorMessage(error))
    return false
  }
}
