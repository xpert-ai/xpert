import { Component, inject } from '@angular/core'
import { ActivatedRoute } from '@angular/router'
import { toSignal } from '@angular/core/rxjs-interop'
import { API_PREFIX } from '@cloud/app/@core/state'
import { PluginApplicationService, PLUGIN_APPLICATION_API } from '@cloud/app/@core/services/plugin-application.service'
import { ApplicationManagementHostComponent } from '@cloud/app/@shared/applications/application-management-host.component'
import { OrganizationEntryComponent } from './organization-entry.component'

@Component({
  standalone: true,
  selector: 'xp-organization-applications-page',
  host: { class: 'flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden' },
  imports: [ApplicationManagementHostComponent],
  providers: [
    PluginApplicationService,
    { provide: PLUGIN_APPLICATION_API, useValue: API_PREFIX + '/organization/setup/apps' }
  ],
  template: `
    @if (flow.entry.context(); as context) {
      @if (context.canManageApplications && flow.task() === 'applications') {
        <xp-application-management-host
          mode="organization"
          [hostId]="context.organization.id"
          [selectionId]="params()?.get('app') ?? undefined"
          (finished)="flow.advance()"
        />
      }
    }
  `
})
export class OrganizationApplicationsPageComponent {
  readonly flow = inject(OrganizationEntryComponent)
  readonly params = toSignal(inject(ActivatedRoute).queryParamMap)
}
