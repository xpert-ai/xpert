import { Dialog } from '@angular/cdk/dialog'
import { Component, DestroyRef, computed, inject, input } from '@angular/core'
import { Router } from '@angular/router'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod/v3'
import { XpertMarketplaceService, type IXpertWorkspace } from '@cloud/app/@core'
import type { XpertViewQuery } from '@xpert-ai/contracts'
import { ExtensionHostOutletComponent, ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension'
import { AgentSquareAccessRequestDialogComponent } from './agent-square/access-request-dialog.component'
import { type BlankXpertWizardResult, XpertNewBlankComponent } from '../xpert/xpert'
import { createAgentTemplateWizardData } from './agents/agent-template-wizard'

const ALL_CATALOG_SLOT = 'organization.explore-all'
const ALL_CATALOG_PROVIDER = 'platform.all-catalog'

const actionPayload = z.object({
  kind: z.enum(['experts', 'applications', 'templates', 'skills', 'connectors']),
  id: z.string().trim().min(1).max(255).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[^/?#]+$/)
    .optional(),
  assistantSlug: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[^/?#]+$/)
    .optional(),
  pluginName: z.string().trim().min(1).max(255).optional(),
  appName: z.string().trim().min(1).max(255).optional(),
  provider: z.string().trim().min(1).max(255).optional()
})

@Component({
  standalone: true,
  selector: 'xp-all-catalog-host',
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
export class AllCatalogHostComponent {
  readonly organizationId = input.required<string>()
  readonly workspace = input<IXpertWorkspace | null>(null)
  readonly search = input('')
  readonly active = input(true)
  readonly slot = ALL_CATALOG_SLOT
  readonly viewKey = `${ALL_CATALOG_PROVIDER}__directory`
  readonly query = computed<XpertViewQuery>(() => ({
    search: this.search().trim() || undefined,
    parameters: this.workspace()?.id ? { workspaceId: this.workspace()?.id } : undefined
  }))

  private readonly registry = inject(ViewClientCommandRegistry)
  private readonly router = inject(Router)
  private readonly dialog = inject(Dialog)
  private readonly marketplace = inject(XpertMarketplaceService)
  private readonly destroy = inject(DestroyRef)

  constructor() {
    const unregisterOpen = this.registry.register(
      'open',
      (payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.organizationId()) return { success: false }
        const parsed = actionPayload.safeParse(payload)
        if (!parsed.success) return { success: false }
        const value = parsed.data
        if (value.kind === 'experts' && value.slug) {
          void this.router.navigate(['/chat/x', value.slug, 'c'])
        } else if (value.kind === 'applications' && value.assistantSlug) {
          void this.router.navigate(['/chat/x', value.assistantSlug, 'c'])
        } else if (value.kind === 'applications' && value.pluginName && value.appName) {
          void this.router.navigate(['/explore/apps', value.appName], {
            queryParams: { plugin: value.pluginName }
          })
        } else if (value.kind === 'templates' && value.id) {
          void firstValueFrom(
            this.dialog.open<BlankXpertWizardResult>(XpertNewBlankComponent, {
              backdropClass: 'backdrop-blur-xs-black',
              panelClass: 'xp-overlay-pane-dialog',
              width: '1360px',
              maxWidth: 'calc(100vw - 32px)',
              disableClose: true,
              data: createAgentTemplateWizardData(value.id, this.workspace())
            }).closed
          ).then((result) => {
            if (result?.xpert?.id && !this.destroy.destroyed) void this.router.navigate(['/xpert/x', result.xpert.id])
          })
        } else if (value.kind === 'skills' && value.id) {
          void this.router.navigate(['/explore'], { queryParams: { tab: 'skills', search: value.id } })
        } else if (value.kind === 'connectors' && value.provider) {
          void this.router.navigate(['/explore'], { queryParams: { tab: 'connectors', search: value.provider } })
        } else {
          return { success: false }
        }
        return { success: true }
      },
      () => this.active()
    )
    const unregisterRequest = this.registry.register(
      'request-access',
      async (payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.organizationId()) return { success: false }
        const parsed = actionPayload.safeParse(payload)
        if (!parsed.success || parsed.data.kind !== 'experts' || !parsed.data.id) return { success: false }
        const item = await firstValueFrom(this.marketplace.getMarketplaceItem(parsed.data.id))
        const reason = await firstValueFrom(
          this.dialog.open<string | null>(AgentSquareAccessRequestDialogComponent, {
            data: { item },
            backdropClass: 'backdrop-blur-xs-black',
            panelClass: 'xp-overlay-pane-dialog',
            maxWidth: 'calc(100vw - 32px)'
          }).closed
        )
        if (reason == null) return { success: true }
        await firstValueFrom(this.marketplace.requestAccess(parsed.data.id, { reason }))
        return { success: true }
      },
      () => this.active()
    )
    this.destroy.onDestroy(() => {
      unregisterOpen()
      unregisterRequest()
    })
  }
}
