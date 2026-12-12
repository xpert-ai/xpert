import { Component, inject } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { SetupApplicationsComponent } from '@cloud/app/@shared/applications/setup-applications.component'
import { API_PREFIX } from '@cloud/app/@core/state'
import { PluginApplicationService, PLUGIN_APPLICATION_API } from '@cloud/app/@core/services/plugin-application.service'
import { SetupApplicationsService, SETUP_APPLICATIONS_API } from '@cloud/app/@core/services/setup-applications.service'
import { APPLICATION_SETUP_NAVIGATION } from '@cloud/app/@shared/applications/application-setup-navigation'
import { OrganizationEntryComponent } from './organization-entry.component'

@Component({
  standalone: true,
  selector: 'xp-organization-applications-page',
  host: { class: 'flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden text-foreground' },
  imports: [TranslateModule, SetupApplicationsComponent],
  providers: [
    SetupApplicationsService,
    PluginApplicationService,
    { provide: SETUP_APPLICATIONS_API, useValue: `${API_PREFIX}/organization/setup/apps` },
    { provide: PLUGIN_APPLICATION_API, useValue: `${API_PREFIX}/organization/setup/apps` },
    {
      provide: APPLICATION_SETUP_NAVIGATION,
      useFactory: () => inject(OrganizationEntryComponent).applicationNavigation
    }
  ],
  template: `
    @if (flow.entry.context(); as context) {
      @if (context.canManageApplications && flow.task() === 'applications') {
        <xp-setup-applications [fixedLayout]="true">
          <header setupHeader class="mx-auto w-full max-w-[1440px] shrink-0 bg-background px-8 py-6 sm:px-12">
            <h1 class="text-2xl font-semibold tracking-tight">
              {{ 'XP.EntryOnboarding.Applications' | translate }}
            </h1>
          </header>
        </xp-setup-applications>
      }
    }
  `
})
export class OrganizationApplicationsPageComponent {
  readonly flow = inject(OrganizationEntryComponent)
}
