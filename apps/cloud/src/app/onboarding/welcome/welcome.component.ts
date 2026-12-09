import { CdkMenuModule } from '@angular/cdk/menu'
import { Component, inject } from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'
import { applicationSetupTarget } from '../../@core/routing/application-setup-target'
import { TranslateModule } from '@ngx-translate/core'
import { injectHelpWebsite } from '../../@core'

@Component({
  standalone: true,
  selector: 'xp-onboarding-welcome',
  templateUrl: './welcome.component.html',
  styleUrls: ['./welcome.component.css'],
  imports: [TranslateModule, CdkMenuModule]
})
export class WelcomeComponent {
  private router = inject(Router)
  private route = inject(ActivatedRoute)
  readonly helpWebsite = injectHelpWebsite()

  navigateTenant() {
    const returnUrl = applicationSetupTarget(this.route.snapshot.queryParamMap.get('returnUrl'))
    this.router.navigate(['onboarding', 'tenant'], { queryParams: returnUrl ? { returnUrl } : {} })
  }
}
