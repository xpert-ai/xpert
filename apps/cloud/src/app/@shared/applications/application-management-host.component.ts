import { Router } from '@angular/router'
import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { Component, DestroyRef, Injector, computed, effect, inject, input, output, signal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod/v3'
import type {
  PluginApplicationSetupInput,
  PluginApplicationToolsetSelection,
  XpertExtensionViewManifest
} from '@xpert-ai/contracts'
import { ZardButtonComponent } from '@xpert-ai/headless-ui'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { ViewExtensionApiService } from '@cloud/app/@core/services/view-extension-api.service'
import { ViewClientCommandRegistry } from '../view-extension/view-client-command-registry.service'
import { RemoteComponentRendererComponent } from '../view-extension/renderers/remote-component-renderer.component'
import { ApplicationViewApi } from './application-view-api'
import type { AdvancedTarget } from './application-advanced-dialog.component'

const target = z.object({
  pluginName: z.string().min(1),
  appName: z.string().min(1),
  installationScope: z.enum(['personal', 'organization'])
})
const advancedTarget = z.union([
  target.extend({ connectorKey: z.string().min(1) }).strict(),
  target.extend({ toolsetKey: z.string().min(1) }).strict()
])

@Component({
  selector: 'xp-application-management-host',
  standalone: true,
  imports: [RemoteComponentRendererComponent, TranslateModule, ZardButtonComponent],
  providers: [
    ApplicationViewApi,
    { provide: ViewExtensionApiService, useExisting: ApplicationViewApi },
    ViewClientCommandRegistry
  ],
  host: { class: 'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground' },
  template: `
    @if (manifest(); as view) {
      <xp-remote-component-renderer
        class="relative min-h-0 flex-1"
        [hostType]="hostType()"
        [hostId]="hostId()"
        [manifest]="view"
        [fillAvailableHeight]="mode() !== 'discover'"
        [isolatedOrigin]="true"
        [query]="query()"
        [active]="active()"
        #frame
      />
      @if (mode() === 'single' && frame.error()) {
        <button z-button zType="outline" class="absolute right-4 top-4" (click)="finished.emit(false)">
          {{ 'XP.ACTIONS.Close' | translate }}
        </button>
      }
    } @else if (failed()) {
      <div role="alert" class="m-auto flex items-center gap-3">
        <button z-button (click)="reload()">{{ 'XP.ACTIONS.Retry' | translate }}</button>
        @if (mode() === 'single') {
          <button z-button zType="outline" (click)="finished.emit(false)">{{ 'XP.ACTIONS.Close' | translate }}</button>
        }
      </div>
    } @else {
      <div
        role="status"
        class="m-auto size-5 animate-spin rounded-full border-2 border-muted-foreground border-r-transparent"
      ></div>
    }
  `
})
export class ApplicationManagementHostComponent {
  readonly mode = input.required<'organization' | 'discover' | 'system' | 'single'>()
  readonly hostId = input.required<string>()
  readonly active = input(true)
  readonly search = input('')
  readonly selectionId = input<string>()
  readonly application = input<PluginApplicationSetupInput>()
  readonly team = input(false)
  readonly settingsOnly = input(false)
  readonly busy = output<boolean>()
  readonly editState = output<{ dirty: boolean; saving: boolean }>()
  readonly finished = output<boolean>()
  readonly manifest = signal<XpertExtensionViewManifest | null>(null)
  readonly failed = signal(false)
  private readonly scope = inject(ApplicationScopeService)
  private readonly api = inject(ApplicationViewApi)
  private readonly applications = inject(PluginApplicationService)
  private readonly dialog = inject(Dialog)
  private readonly injector = inject(Injector)
  private readonly destroy = inject(DestroyRef)
  private readonly runtime = inject(PluginRuntimeRestartService)
  private readonly retry = signal(0)
  private readonly revision = signal(0)
  private readonly tool = signal<(PluginApplicationToolsetSelection & { owner: string }) | undefined>(undefined)
  private editor?: DialogRef<PluginApplicationToolsetSelection>
  private generation = 0
  private opening = false
  readonly query = computed(() => {
    const app = this.application()
    const tool = this.tool()
    return {
      selectionId: this.selectionId(),
      ...(this.mode() === 'discover' ? { search: this.search() } : {}),
      parameters: {
        detailRevision: this.revision(),
        integrationSettings: true,
        settingsOnly: this.settingsOnly(),
        team: this.team(),
        canRestart: this.mode() === 'system' && this.runtime.canRestart(),
        ...(app ? { pluginName: app.pluginName, appName: app.appName, installationScope: app.installationScope } : {}),
        ...(tool ? { toolKey: tool.key, toolId: tool.toolsetId, toolOwner: tool.owner } : {})
      }
    }
  })
  readonly hostType = computed(() => (this.mode() === 'discover' ? 'organization' : this.mode()))
  reload() {
    this.retry.update((n) => n + 1)
  }

  constructor() {
    const registry = inject(ViewClientCommandRegistry)
    registry.register('open', (payload, ctx) => {
      const parsed = z
        .object({
          slug: z
            .string()
            .trim()
            .min(1)
            .max(255)
            .regex(/^[^/?#]+$/)
        })
        .safeParse(payload)
      if (ctx.hostId !== this.hostId() || this.mode() === 'system' || !parsed.success) return { success: false }
      if (this.mode() === 'organization') this.finished.emit(false)
      void this.injector.get(Router).navigate(['/chat/x', parsed.data.slug, 'c'])
      return { success: true }
    })
    registry.register('finished', (payload, ctx) => {
      if (ctx.hostId !== this.hostId()) return { success: false }
      this.finished.emit(!!payload && typeof payload === 'object' && 'changed' in payload && payload.changed === true)
      return { success: true }
    })
    registry.register('changed', (_, ctx) => {
      if (ctx.hostId !== this.hostId()) return { success: false }
      this.applications.refreshResources()
      return { success: true }
    })
    registry.register('busy', (payload, ctx) => {
      if (ctx.hostId !== this.hostId()) return { success: false }
      const state = payload && typeof payload === 'object' ? payload : {}
      const busy = 'busy' in state && state.busy === true
      if (this.mode() === 'single') {
        this.editState.emit({
          dirty: busy && 'dirty' in state && state.dirty === true,
          saving: busy && 'saving' in state && state.saving === true
        })
      }
      if (!busy || this.mode() !== 'single') this.tool.set(undefined)
      this.busy.emit(busy)
      return { success: true }
    })
    for (const [key, path] of [
      ['models', '/settings/copilot'],
      ['integrations', '/settings/integration']
    ]) {
      registry.register(key, (_, ctx) => {
        if (!this.hostId() || ctx.hostId !== this.hostId()) return { success: false }
        window.open(path, '_blank', 'noopener,noreferrer')
        return { success: true }
      })
    }
    registry.register('restart', (_, ctx) => {
      if (
        this.mode() !== 'system' ||
        ctx.hostId !== this.hostId() ||
        !this.runtime.canRestart() ||
        !this.runtime.requiresManualRestart()
      )
        return { success: false }
      void this.runtime.confirmAndRestart()
      return { success: true }
    })
    registry.register('advanced', (payload, ctx) => this.openAdvanced(payload, ctx.hostId))
    effect((cleanup) => {
      this.retry()
      this.scope.key()
      const id = this.hostId()
      const mode = this.mode()
      this.manifest.set(null)
      this.failed.set(false)
      this.tool.set(undefined)
      this.opening = false
      if (!id) return
      if (mode === 'single' && !target.safeParse(this.application()).success) {
        this.failed.set(true)
        return
      }
      const sub = this.api.manifest(id, mode).subscribe({
        next: (view) => this.manifest.set(view),
        error: () => this.failed.set(true)
      })
      cleanup(() => {
        this.generation++
        if (!this.destroy.destroyed) this.busy.emit(false)
        sub.unsubscribe()
        this.editor?.close()
      })
    })
  }

  private async openAdvanced(payload: unknown, id: string) {
    const parsed = advancedTarget.safeParse(payload)
    if (!parsed.success || this.opening || this.editor || this.hostId() !== id) return { success: false }
    const { pluginName, appName, installationScope } = parsed.data
    const application = { pluginName, appName, installationScope }
    const app = this.application()
    if (
      this.mode() === 'single'
        ? !app ||
          app.pluginName !== pluginName ||
          app.appName !== appName ||
          app.installationScope !== installationScope
        : installationScope !== 'organization'
    )
      return { success: false }
    const scope = this.scope.key()
    const generation = this.generation
    const active = () =>
      !this.destroy.destroyed && this.generation === generation && this.hostId() === id && this.scope.key() === scope
    this.opening = true
    try {
      const [detail, { ApplicationAdvancedDialogComponent }] = await Promise.all([
        firstValueFrom(this.applications.getDetail(pluginName, appName, installationScope)),
        import('./application-advanced-dialog.component')
      ])
      if (!active() || detail.status.initializationAccess !== 'allowed') throw new Error('Unavailable configuration')
      let data: AdvancedTarget
      if ('connectorKey' in parsed.data)
        data = { kind: 'connector', key: parsed.data.connectorKey, application, detail }
      else if ('toolsetKey' in parsed.data) data = { kind: 'toolset', key: parsed.data.toolsetKey, application, detail }
      else return { success: false }
      const requirements =
        data.kind === 'connector' ? detail.preflight.connectorRequirements : detail.preflight.toolsetRequirements
      if (!requirements?.some((item) => item.key === data.key && item.providerAvailable))
        throw new Error('Unavailable provider')
      const dialog = this.dialog.open<PluginApplicationToolsetSelection>(ApplicationAdvancedDialogComponent, {
        data,
        injector: this.injector,
        disableClose: true,
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog'
      })
      this.editor = dialog
      // The native editor can outlive a frame request. Return immediately and refresh only its originating frame.
      dialog.closed.subscribe((choice) => {
        if (this.editor === dialog) this.editor = undefined
        if (active()) {
          this.tool.set(
            choice ? { ...choice, owner: JSON.stringify([pluginName, appName, installationScope]) } : undefined
          )
          this.revision.update((n) => n + 1)
        }
      })
      return { success: true }
    } finally {
      if (active()) this.opening = false
    }
  }
}
