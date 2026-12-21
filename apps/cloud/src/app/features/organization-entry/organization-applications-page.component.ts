import { ActivatedRoute } from '@angular/router'
import { toSignal } from '@angular/core/rxjs-interop'
import { firstValueFrom } from 'rxjs'
import type { XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'
import { ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension/view-client-command-registry.service'
import { RemoteComponentRendererComponent } from '@cloud/app/@shared/view-extension/renderers/remote-component-renderer.component'
import { SetupApplicationCoordinator } from '@cloud/app/@core/services/setup-application-coordinator.service'
import { OrganizationApplicationsViewApi } from './organization-applications-view-api'
import { Component, inject, effect, signal, computed } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { API_PREFIX } from '@cloud/app/@core/state'
import { PluginApplicationService, PLUGIN_APPLICATION_API } from '@cloud/app/@core/services/plugin-application.service'
import { SetupApplicationsService, SETUP_APPLICATIONS_API } from '@cloud/app/@core/services/setup-applications.service'
import { APPLICATION_SETUP_NAVIGATION } from '@cloud/app/@shared/applications/application-setup-navigation'
import { OrganizationEntryComponent } from './organization-entry.component'

@Component({
  standalone: true,
  selector: 'xp-organization-applications-page',
  host: { class: 'flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden text-foreground' },
  imports: [TranslateModule, ZardButtonComponent, RemoteComponentRendererComponent],
  providers: [
    OrganizationApplicationsViewApi,
    { provide: ViewExtensionApiService, useExisting: OrganizationApplicationsViewApi },
    ViewClientCommandRegistry,
    SetupApplicationCoordinator,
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
        @if (manifest(); as view) {
          <xp-remote-component-renderer
            class="relative min-h-0 flex-1"
            hostType="organization"
            [hostId]="context.organization.id"
            [manifest]="view"
            [fillAvailableHeight]="true"
            [isolatedOrigin]="true"
            [query]="query()"
          />
        } @else if (state() === 'failed') {
          <button z-button class="m-auto" (click)="retry.update(increment)">
            {{ 'XP.ACTIONS.Retry' | translate }}
          </button>
        } @else {
          <div
            role="status"
            class="m-auto size-5 animate-spin rounded-full border-2 border-muted-foreground border-r-transparent"
          ></div>
        }
      }
    }
  `
})
export class OrganizationApplicationsPageComponent {
  readonly flow = inject(OrganizationEntryComponent)
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap)
  readonly detailRevision = signal(0)
  readonly query = computed(() => ({
    selectionId: this.params()?.get('app') ?? undefined,
    parameters: { detailRevision: this.detailRevision() }
  }))
  readonly manifest = signal<XpertExtensionViewManifest | null>(null)
  readonly state = signal<'loading' | 'failed'>('loading')
  readonly retry = signal(0)
  readonly increment = (value: number) => value + 1
  readonly id = computed(() => {
    const context = this.flow.entry.context()
    return context?.canManageApplications && this.flow.task() === 'applications' ? context.organization.id : null
  })
  constructor() {
    const api = inject(OrganizationApplicationsViewApi)
    const registry = inject(ViewClientCommandRegistry)
    const applications = inject(SetupApplicationsService)
    const coordinator = inject(SetupApplicationCoordinator)
    registry.register('finished', async () => {
      await this.flow.advance()
      return { success: true }
    })
    registry.register('models', () => {
      window.open('/settings/copilot', '_blank', 'noopener,noreferrer')
      return { success: true }
    })
    registry.register('advanced', async (payload, ctx) => {
      if (!payload || typeof payload !== 'object' || !('appName' in payload) || !('pluginName' in payload))
        return { success: false }
      const catalog = await firstValueFrom(applications.catalog())
      const item = catalog.find((app) => app.pluginName === payload.pluginName && app.appName === payload.appName)
      if (!item || ctx.hostId !== this.id()) return { success: false }
      // The credential dialog may stay open longer than an iframe request.
      void coordinator.configure(item).then(() => {
        if (ctx.hostId === this.id()) this.detailRevision.update(this.increment)
      })
      return { success: true }
    })
    effect((cleanup) => {
      this.retry()
      const id = this.id()
      this.manifest.set(null)
      this.state.set('loading')
      if (!id) return
      const sub = api.manifest(id).subscribe({
        next: (view) => this.manifest.set(view),
        error: () => this.state.set('failed')
      })
      cleanup(() => sub.unsubscribe())
    })
  }
}
