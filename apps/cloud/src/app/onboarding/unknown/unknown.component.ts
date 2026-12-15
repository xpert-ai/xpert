import { Component } from '@angular/core'
import { ReactiveFormsModule } from '@angular/forms'
import { ZardIconComponent, XpCommonModule } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { injectHelpWebsite } from '../../@core'

@Component({
  standalone: true,
  selector: 'onboarding-unknown',
  templateUrl: './unknown.component.html',
  styleUrls: ['./unknown.component.scss'],
  imports: [ZardIconComponent, ReactiveFormsModule, TranslateModule, XpCommonModule]
})
export class OnboardingUnknownComponent {
  readonly helpWebsite = injectHelpWebsite()
}
