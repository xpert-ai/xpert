import { Component, DestroyRef, computed, inject, input, output } from '@angular/core'
import { z } from 'zod/v3'
import { ExtensionHostOutletComponent, ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension'
import type { IXpertWorkspace } from '@cloud/app/@core'
import type { XpertViewQuery } from '@xpert-ai/contracts'

const SKILL_CATALOG_SLOT = 'organization.explore-skills'
const SKILL_CATALOG_PROVIDER = 'platform.skill-catalog'

@Component({
  standalone: true,
  selector: 'xp-skill-catalog-host',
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
export class SkillCatalogHostComponent {
  readonly organizationId = input.required<string>()
  readonly workspace = input<IXpertWorkspace | null>(null)
  readonly search = input('')
  readonly active = input(true)
  readonly installedCountChange = output<number>()
  readonly slot = SKILL_CATALOG_SLOT
  readonly viewKey = `${SKILL_CATALOG_PROVIDER}__directory`
  readonly query = computed<XpertViewQuery>(() => ({
    search: this.search().trim() || undefined,
    parameters: this.workspace()?.id ? { workspaceId: this.workspace()?.id } : undefined
  }))

  private readonly registry = inject(ViewClientCommandRegistry)
  private readonly destroy = inject(DestroyRef)

  constructor() {
    const unregister = this.registry.register(
      'installed-count',
      (payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.organizationId()) return { success: false }
        const parsed = z.object({ count: z.number().int().min(0) }).safeParse(payload)
        if (!parsed.success) return { success: false }
        this.installedCountChange.emit(parsed.data.count)
        return { success: true }
      },
      () => this.active()
    )
    this.destroy.onDestroy(unregister)
  }
}
