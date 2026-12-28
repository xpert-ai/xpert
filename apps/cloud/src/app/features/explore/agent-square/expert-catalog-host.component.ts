import { Dialog } from '@angular/cdk/dialog'
import { Component, DestroyRef, computed, inject, input } from '@angular/core'
import { Router } from '@angular/router'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod/v3'
import { ExtensionHostOutletComponent, ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension'
import type { XpertViewQuery } from '@xpert-ai/contracts'
import { AgentSquareReviewRequestsDialogComponent } from './review-requests-dialog.component'

const EXPERT_CATALOG_SLOT = 'organization.explore-catalog'
const EXPERT_CATALOG_PROVIDER = 'platform.expert-catalog'

@Component({
  standalone: true,
  selector: 'xp-expert-catalog-host',
  imports: [ExtensionHostOutletComponent],
  host: { class: 'block min-h-0 min-w-0 w-full' },
  template: `
    <xp-extension-host-outlet
      mode="single-view"
      hostType="organization"
      [hostId]="hostId()"
      [slot]="slot"
      [viewKey]="viewKey"
      [query]="query()"
      [active]="active()"
    />
  `
})
export class ExpertCatalogHostComponent {
  readonly hostId = input.required<string>()
  readonly search = input('')
  readonly active = input(true)
  readonly slot = EXPERT_CATALOG_SLOT
  readonly viewKey = `${EXPERT_CATALOG_PROVIDER}__directory`
  readonly query = computed<XpertViewQuery>(() => ({ search: this.search().trim() || undefined }))

  private readonly registry = inject(ViewClientCommandRegistry)
  private readonly router = inject(Router)
  private readonly dialog = inject(Dialog)
  private readonly destroy = inject(DestroyRef)

  constructor() {
    const unregisterOpen = this.registry.register(
      'open',
      (payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.hostId()) return { success: false }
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
        if (!parsed.success) return { success: false }
        void this.router.navigate(['/chat/x', parsed.data.slug, 'c'])
        return { success: true }
      },
      () => this.active()
    )
    const unregisterReview = this.registry.register(
      'review',
      async (_payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.hostId()) return { success: false }
        const changed = await firstValueFrom(
          this.dialog.open<boolean>(AgentSquareReviewRequestsDialogComponent, {
            maxWidth: 'calc(100vw - 32px)',
            backdropClass: 'backdrop-blur-xs-black',
            panelClass: 'xp-overlay-pane-dialog'
          }).closed
        )
        return { success: true, changed: changed === true }
      },
      () => this.active()
    )
    this.destroy.onDestroy(() => {
      unregisterOpen()
      unregisterReview()
    })
  }
}
