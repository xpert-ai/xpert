import { inject } from '@angular/core'
import { ActivatedRouteSnapshot, Router } from '@angular/router'
import { applicationSetupTarget } from '../routing/application-setup-target'
import { map } from 'rxjs/operators'
import { TenantService } from '../services'

export function onboardGuard(route: ActivatedRouteSnapshot) {
  const tenantService = inject(TenantService)
  const router = inject(Router)
  return tenantService.getOnboard().pipe(
    // can onboard or navigate to home
    map((onboard) => {
      if (onboard.tenant) {
        router.navigateByUrl(applicationSetupTarget(route.queryParamMap.get('returnUrl')) ?? '/home/')
        return false
      } else if (onboard.error) {
        router.navigate(['/onboarding/unknown'])
        return false
      }
      return true
    })
  )
}
