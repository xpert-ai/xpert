import { Dialog } from '@angular/cdk/dialog'
import { Component, DestroyRef, inject, input } from '@angular/core'
import { Router } from '@angular/router'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod/v3'
import type { XpertViewQuery } from '@xpert-ai/contracts'
import { ExtensionHostOutletComponent, ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension'
import { type BlankXpertWizardResult, XpertNewBlankComponent } from '../../xpert/xpert'
import { createAgentTemplateWizardData } from '../agents/agent-template-wizard'
import type { IXpertWorkspace } from '@cloud/app/@core'

const TEMPLATE_CATALOG_SLOT = 'organization.explore-templates'
const TEMPLATE_CATALOG_PROVIDER = 'platform.template-catalog'

@Component({
  standalone: true,
  selector: 'xp-template-catalog-host',
  imports: [ExtensionHostOutletComponent],
  host: { class: 'block min-h-0 min-w-0 w-full' },
  template: `
    <xp-extension-host-outlet
      mode="single-view"
      hostType="organization"
      [hostId]="organizationId()"
      [slot]="slot"
      [viewKey]="viewKey"
      [query]="query()"
      [active]="active()"
    />
  `
})
export class TemplateCatalogHostComponent {
  readonly organizationId = input.required<string>()
  readonly workspace = input<IXpertWorkspace | null>(null)
  readonly search = input('')
  readonly active = input(true)
  readonly slot = TEMPLATE_CATALOG_SLOT
  readonly viewKey = `${TEMPLATE_CATALOG_PROVIDER}__directory`
  readonly query = () => ({ search: this.search().trim() || undefined }) satisfies XpertViewQuery

  private readonly registry = inject(ViewClientCommandRegistry)
  private readonly router = inject(Router)
  private readonly dialog = inject(Dialog)
  private readonly destroy = inject(DestroyRef)

  constructor() {
    const unregister = this.registry.register(
      'open',
      (payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.organizationId()) return { success: false }
        const parsed = z
          .object({
            id: z
              .string()
              .trim()
              .min(1)
              .max(255)
              .regex(/^[^/?#]+$/)
          })
          .safeParse(payload)
        if (!parsed.success) return { success: false }
        void firstValueFrom(
          this.dialog.open<BlankXpertWizardResult>(XpertNewBlankComponent, {
            backdropClass: 'backdrop-blur-xs-black',
            panelClass: 'xp-overlay-pane-dialog',
            width: '1360px',
            maxWidth: 'calc(100vw - 32px)',
            disableClose: true,
            data: createAgentTemplateWizardData(parsed.data.id, this.workspace())
          }).closed
        ).then((result) => {
          if (result?.xpert?.id && !this.destroy.destroyed) void this.router.navigate(['/xpert/x', result.xpert.id])
        })
        return { success: true }
      },
      () => this.active()
    )
    this.destroy.onDestroy(unregister)
  }
}
