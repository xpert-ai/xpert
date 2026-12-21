import { Component, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import {
  XpDialogFrameImports,
  XpI18nPipe,
  ZardButtonComponent,
  ZardIconComponent,
  ZardSelectImports
} from '@xpert-ai/headless-ui'
import { CopilotModelSelectComponent } from '@cloud/app/@shared/copilot/copilot-model-select/select.component'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { AppNotificationsComponent } from './app-notifications.component'
import { AppRoleRecipientsComponent } from './app-role-recipients.component'
import { AppModelSetupComponent } from './app-model-setup.component'
import { AppOrganizationSettingsComponent } from './app-organization-settings.component'
import { ApplicationConnectorsComponent } from './app-connectors.component'
import { ApplicationToolsetsComponent } from './app-toolsets.component'
import type { ApplicationSetupState } from './app-setup-state'

@Component({
  standalone: true,
  selector: 'xp-application-setup-form',
  imports: [
    FormsModule,
    RouterLink,
    TranslateModule,
    XpI18nPipe,
    ...XpDialogFrameImports,
    ...ZardSelectImports,
    ZardButtonComponent,
    ZardIconComponent,
    CopilotModelSelectComponent,
    IconComponent,
    AppNotificationsComponent,
    AppRoleRecipientsComponent,
    AppModelSetupComponent,
    AppOrganizationSettingsComponent,
    ApplicationConnectorsComponent,
    ApplicationToolsetsComponent
  ],
  templateUrl: './app-setup-form.component.html'
})
export class ApplicationSetupFormComponent {
  readonly state = input.required<ApplicationSetupState>()
  readonly compact = input(false)
  readonly inline = input(false)
  readonly organizationPage = input(false)
}
