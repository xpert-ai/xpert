import { Component, Injectable, computed, effect, inject, input, output, signal, viewChild } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { of, throwError } from 'rxjs'
import { z } from 'zod/v3'
import type { PluginApplicationDetail, PluginApplicationScope, XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'
import { ViewClientCommandRegistry } from '../view-extension/view-client-command-registry.service'
import { RemoteComponentRendererComponent } from '../view-extension/renderers/remote-component-renderer.component'
import { applicationOverview } from '../../../../../../libs/utils/application-directory'
import { ApplicationViewApi } from './application-view-api'

const intent = z.union([
  z.object({ height: z.number().int().positive() }).strict(),
  z.object({ scope: z.enum(['organization', 'personal', 'tenant']) }).strict(),
  z.object({ event: z.enum(['open', 'setup', 'settings', 'changed']) }).strict()
])

// The page has already loaded the scoped detail for its native panels. Give this
// frame a presentation projection and only the release operations for that app.
@Injectable()
export class ApplicationDetailApi extends ApplicationViewApi {
  current?: () => PluginApplicationDetail
  override getViewData(mode: string, id: string) {
    const detail = this.current?.()
    if (mode !== 'single' || !detail || detail.application.id !== id)
      return throwError(() => new Error('Unavailable detail'))
    return of({ item: { ...applicationOverview(detail), canOpen: !!detail.status.assistantSlug } })
  }
  override executeAction(
    mode: string,
    id: string,
    key: string,
    action: string,
    body: { input?: Record<string, unknown> | null }
  ) {
    const detail = this.current?.()
    const app = detail?.application
    const target = body.input
    if (
      mode !== 'single' ||
      !app ||
      app.id !== id ||
      !detail.canUpdate ||
      app.scope === 'tenant' ||
      (action !== 'update-progress' && action !== 'update') ||
      !target ||
      app.pluginName !== target.pluginName ||
      app.appName !== target.appName ||
      app.scope !== target.installationScope
    )
      return throwError(() => new Error('Unavailable action'))
    return super.executeAction(mode, id, key, action, body)
  }
}

@Component({
  selector: 'xp-application-detail-host',
  standalone: true,
  imports: [RemoteComponentRendererComponent, TranslateModule, ZardButtonComponent],
  providers: [
    ApplicationDetailApi,
    { provide: ViewExtensionApiService, useExisting: ApplicationDetailApi },
    ViewClientCommandRegistry
  ],
  host: { class: 'relative flex min-w-0 flex-col', '[style.height.px]': 'height()' },
  template: `
    @if (manifest(); as view) {
      <xp-remote-component-renderer
        class="relative min-h-0 flex-1"
        hostType="single"
        [hostId]="appId()"
        [manifest]="view"
        [fillAvailableHeight]="true"
        [isolatedOrigin]="true"
        [query]="query()"
      />
    } @else if (failed()) {
      <button z-button class="m-auto" (click)="reload()">{{ 'XP.ACTIONS.Retry' | translate }}</button>
    } @else {
      <div
        role="status"
        class="m-auto size-5 animate-spin rounded-full border-2 border-muted-foreground border-r-transparent"
      ></div>
    }
  `
})
export class ApplicationDetailHostComponent {
  readonly detail = input.required<PluginApplicationDetail>()
  readonly disabled = input(false)
  readonly appId = computed(() => this.detail().application.id)
  readonly scopeChange = output<PluginApplicationScope>()
  readonly configure = output<boolean>()
  readonly open = output<void>()
  readonly changed = output<void>()
  readonly height = signal(520)
  readonly manifest = signal<XpertExtensionViewManifest | null>(null)
  readonly failed = signal(false)
  private readonly retry = signal(0)
  private readonly revision = signal(0)
  private readonly updateFocus = signal(0)
  private readonly renderer = viewChild(RemoteComponentRendererComponent)
  focusUpdate() {
    if (!this.detail().canUpdate || this.disabled()) return
    // The dialog restores focus to the reset trigger. Focus the isolated frame
    // from the host before asking its document to focus the update button.
    const frame = this.renderer()?.frame()?.nativeElement
    frame?.focus({ preventScroll: true })
    frame?.scrollIntoView({ block: 'start' })
    this.updateFocus.update((value) => value + 1)
  }
  readonly query = computed(() => ({
    parameters: {
      overview: true,
      revision: this.revision(),
      disabled: this.disabled(),
      updateFocus: this.updateFocus()
    }
  }))
  reload() {
    this.retry.update((n) => n + 1)
  }
  constructor() {
    const api = inject(ApplicationDetailApi)
    api.current = () => this.detail()
    inject(ViewClientCommandRegistry).register('detail', (payload, ctx) => {
      const parsed = intent.safeParse(payload)
      if (
        !parsed.success ||
        ctx.hostType !== 'single' ||
        ctx.hostId !== this.appId() ||
        ctx.viewKey !== this.manifest()?.key
      )
        return { success: false }
      const data = parsed.data
      const detail = this.detail()
      if ('height' in data) this.height.set(Math.min(30000, Math.max(240, data.height + 2)))
      else if ('event' in data && data.event === 'changed' && detail.canUpdate) this.changed.emit()
      else if (this.disabled()) return { success: false }
      else if ('scope' in data) this.scopeChange.emit(data.scope)
      else if (
        'event' in data &&
        data.event === 'open' &&
        detail.status.status === 'ready' &&
        detail.status.assistantSlug
      )
        this.open.emit()
      else if ('event' in data && data.event === 'settings' && applicationOverview(detail).canEditSettings)
        this.configure.emit(true)
      else if (
        'event' in data &&
        data.event === 'setup' &&
        detail.application.scope !== 'tenant' &&
        detail.status.status !== 'initializing'
      )
        this.configure.emit(false)
      else return { success: false }
      return { success: true }
    })
    effect(() => {
      this.detail()
      this.updateFocus.set(0)
      this.revision.update((n) => n + 1)
    })
    effect((cleanup) => {
      this.retry()
      const id = this.appId()
      this.failed.set(false)
      this.manifest.set(null)
      const sub = api.manifest(id, 'single').subscribe({
        next: (view) =>
          this.manifest.set({
            ...view,
            actions: view.actions?.filter((a) => a.key === 'update' || a.key === 'update-progress'),
            clientCommands: [{ key: 'detail' }]
          }),
        error: () => this.failed.set(true)
      })
      cleanup(() => sub.unsubscribe())
    })
  }
}
