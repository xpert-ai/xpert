import { NgTemplateOutlet } from '@angular/common'
import {
  Component,
  ChangeDetectionStrategy,
  ElementRef,
  TemplateRef,
  effect,
  inject,
  input,
  signal,
  viewChild,
  computed
} from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import {
  AGENT_WORKBENCH_SLOT,
  WORKBENCH_NAVIGATION_OPEN_COMMAND,
  WORKBENCH_EXTENSION_VIEW_TARGET
} from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { ActivityCenterService, ACTIVITY_VIEW_KEY } from '../../../@core/services/activity-center.service'
import { ExtensionHostOutletComponent } from '../../../@shared/view-extension/extension-host-outlet.component'
import { ViewClientCommandRegistry } from '../../../@shared/view-extension/view-client-command-registry.service'

const openView = z
  .object({
    target: z.literal(WORKBENCH_EXTENSION_VIEW_TARGET),
    viewKey: z.literal(ACTIVITY_VIEW_KEY),
    selectionId: z.string().max(200).optional(),
    parameters: z
      .object({
        scope: z.enum(['mine', 'projects']),
        filter: z.string().max(40),
        q: z.string().max(160)
      })
      .strict()
      .optional()
  })
  .strict()

@Component({
  standalone: true,
  selector: 'xp-activity-launcher',
  imports: [NgTemplateOutlet, TranslateModule, ZardIconComponent, ExtensionHostOutletComponent],
  providers: [ViewClientCommandRegistry],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!collapsed()) {
      <ng-container [ngTemplateOutlet]="activityButtons" />
    }
    <ng-template #activityButtons>
      @if (client.badges(); as data) {
        @let activeLabel = 'Activity.ActiveCount' | translate: { count: data.active };
        <div class="me-1.5 flex shrink-0 items-center gap-1 text-xs font-medium tabular-nums">
          <button
            type="button"
            class="inline-flex min-h-[24px] min-w-[24px] items-center justify-center rounded-full border border-divider-regular px-1.5 text-text-secondary hover:bg-accent hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-haspopup="dialog"
            [attr.title]="activeLabel"
            [attr.aria-label]="activeLabel"
            (click)="open($event)"
          >
            @if (data.active) {
              {{ data.active > 999 ? '999+' : data.active }}
            } @else {
              <z-icon zType="huge-activity" zSize="sm" />
            }
          </button>
          @if (data.attention) {
            @let attentionLabel = 'Activity.AttnFilter' | translate: { count: data.attention };
            <button
              type="button"
              aria-haspopup="dialog"
              class="inline-flex min-h-[24px] min-w-[24px] items-center justify-center gap-1 rounded-full px-1 text-text-warning hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              [attr.title]="attentionLabel"
              [attr.aria-label]="attentionLabel"
              (click)="open($event, true)"
            >
              <z-icon zType="huge-alert" zSize="sm" aria-hidden="true" />{{
                data.attention > 999 ? '999+' : data.attention
              }}
            </button>
          }
        </div>
      }
    </ng-template>
    <dialog
      #panel
      [attr.aria-label]="'Activity.Title' | translate"
      class="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-lg overflow-hidden border-l border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-transparent"
      (cancel)="close()"
      (close)="visible.set(false)"
      (click)="backdrop($event)"
    >
      @if (visible()) {
        <button
          type="button"
          class="absolute top-4 right-3 z-10 rounded-md p-2 hover:bg-muted"
          [attr.aria-label]="'Activity.Close' | translate"
          (click)="close()"
        >
          <z-icon zType="huge-close" />
        </button>
        @defer (when visible()) {
          <xp-extension-host-outlet
            class="size-full"
            mode="single-view"
            hostType="agent"
            [hostId]="bosi()"
            [slot]="slot"
            [viewKey]="key"
            [query]="query()"
            [fillAvailableHeight]="true"
          />
        } @placeholder {
          <p class="p-6">{{ 'Activity.Loading' | translate }}</p>
        }
      }
    </dialog>
  `
})
export class ActivityLauncherComponent {
  readonly slot = AGENT_WORKBENCH_SLOT
  readonly key = ACTIVITY_VIEW_KEY
  readonly bosi = input.required<string>()
  readonly collapsed = input(false)
  // The flyout can render the same buttons without moving the dialog or starting a second badge subscription.
  readonly actions = viewChild.required<TemplateRef<unknown>>('activityButtons')
  readonly client = inject(ActivityCenterService)
  readonly visible = signal(false)
  readonly attentionOnly = signal(false)
  readonly query = computed(() => ({
    parameters: { compact: true, filter: this.attentionOnly() ? 'attention' : 'all' }
  }))
  private readonly panel = viewChild.required<ElementRef<HTMLDialogElement>>('panel')
  private readonly commands = inject(ViewClientCommandRegistry)
  constructor() {
    effect((cleanup) => {
      const host = this.bosi()
      const panel = this.panel().nativeElement
      const sub = this.client.watch(host).subscribe((data) => this.client.badges.set(data))
      // This registry is provided locally so that an overlay cannot intercept commands from other tabs.
      const unregisterRead = this.commands.register('activity_center_read', async (payload, ctx) => {
        const current = () => this.visible() && this.bosi() === host
        if (
          !current() ||
          ctx.hostId !== host ||
          ctx.hostType !== 'agent' ||
          ctx.viewKey !== this.key ||
          ctx.manifest.key !== this.key ||
          ctx.manifest.source.provider !== 'platform.activity-center' ||
          ctx.manifest.source.plugin
        )
          return { success: false, code: 'forbidden' }
        const result = await this.client.readPersonal(host, ctx.runtimeScope ?? {}, payload)
        return current() ? result : { success: false, code: 'stale_context' }
      })
      const unregister = this.commands.register(WORKBENCH_NAVIGATION_OPEN_COMMAND, async (payload, ctx) => {
        const parsed = openView.safeParse(payload)
        if (
          !parsed.success ||
          !this.visible() ||
          host !== this.bosi() ||
          ctx.hostId !== host ||
          ctx.hostType !== 'agent' ||
          ctx.viewKey !== this.key
        )
          return { success: false }
        const success = await this.client.open(parsed.data.selectionId, parsed.data.parameters)
        if (success) this.close()
        return { success }
      })
      cleanup(() => {
        unregisterRead()
        unregister()
        sub.unsubscribe()
        this.client.badges.set(null)
        if (panel.open) panel.close()
        this.visible.set(false)
      })
    })
  }
  open(event: Event, attention = false) {
    event.stopPropagation()
    this.attentionOnly.set(attention)
    this.visible.set(true)
    this.panel().nativeElement.showModal()
  }
  close() {
    this.panel().nativeElement.close()
    this.visible.set(false)
  }
  backdrop(e: MouseEvent) {
    if (e.target === this.panel().nativeElement && e.clientX < this.panel().nativeElement.getBoundingClientRect().left)
      this.close()
  }
}
