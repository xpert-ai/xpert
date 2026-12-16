import { Component, inject } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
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
  imports: [TranslateModule, ZardIconComponent, SetupApplicationsComponent],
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
          <header
            setupHeader
            class="mx-auto flex w-full max-w-[1536px] shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-4 sm:px-6 sm:py-5 lg:px-10"
          >
            <div class="min-w-0">
              <h1 class="text-2xl font-semibold tracking-tight">{{ 'XP.EntryOnboarding.Applications' | translate }}</h1>
              <p class="mt-1.5 hidden text-sm text-muted-foreground sm:block">
                {{ 'XP.EntryOnboarding.ApplicationsDescription' | translate }}
              </p>
            </div>
            <div class="flex min-w-0 items-center gap-2 text-sm">
              <z-icon zType="huge-building" class="shrink-0 text-muted-foreground" />
              <span class="truncate font-medium" [title]="context.organization.name">{{
                context.organization.name
              }}</span>
              <span class="shrink-0 border-l border-border pl-3 text-muted-foreground">{{
                'XP.EntryOnboarding.SharedConfiguration' | translate
              }}</span>
            </div>
          </header>
        </xp-setup-applications>
      }
    }
  `
})
export class OrganizationApplicationsPageComponent {
  readonly flow = inject(OrganizationEntryComponent)
}
