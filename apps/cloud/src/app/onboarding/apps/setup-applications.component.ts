import { Component } from '@angular/core'
import { SetupApplicationsComponent } from '@cloud/app/@shared/applications/setup-applications.component'
import { OnboardingHeaderComponent } from '@cloud/app/@shared/onboarding/onboarding-header.component'

/** The onboarding route supplies its header to the shared application directory. */
@Component({
  standalone: true,
  imports: [SetupApplicationsComponent, OnboardingHeaderComponent],
  host: { class: 'block w-full min-w-0' },
  template: `
    <xp-setup-applications #applications>
      <xp-onboarding-header
        setupHeader
        [activeStep]="2"
        [canEditModel]="!applications.hasActiveSetup() && !applications.finishing()"
        (selectedIndexChange)="applications.changeStep($event)"
      />
    </xp-setup-applications>
  `
})
export class SetupApplicationsPageComponent {}
