import { Dialog, DIALOG_DATA } from '@angular/cdk/dialog'
import { Component, DestroyRef, inject, input } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod/v3'
import { ExtensionHostOutletComponent, ViewClientCommandRegistry } from '@cloud/app/@shared/view-extension'
import { ConnectorCatalogComponent } from '@cloud/app/@shared/connectors/connector-catalog.component'
import type { IXpertWorkspace } from '@xpert-ai/contracts'

const CONNECTOR_CATALOG_SLOT = 'organization.explore-connectors'
const CONNECTOR_CATALOG_PROVIDER = 'platform.connector-catalog'

type ConnectorDialogData = { workspace: IXpertWorkspace; provider: string }

@Component({
  standalone: true,
  imports: [ConnectorCatalogComponent],
  template: `<xp-connector-catalog [workspace]="data.workspace" [linkedProvider]="data.provider" />`
})
class ConnectorDialogLauncherComponent {
  readonly data = inject<ConnectorDialogData>(DIALOG_DATA)
}

@Component({
  standalone: true,
  selector: 'xp-connector-catalog-host',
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
export class ConnectorCatalogHostComponent {
  readonly workspace = input.required<IXpertWorkspace>()
  readonly search = input('')
  readonly active = input(true)
  readonly slot = CONNECTOR_CATALOG_SLOT
  readonly viewKey = `${CONNECTOR_CATALOG_PROVIDER}__directory`
  readonly organizationId = () => this.workspace().organizationId
  readonly query = () => ({
    search: this.search().trim() || undefined,
    parameters: { workspaceId: this.workspace().id }
  })

  private readonly registry = inject(ViewClientCommandRegistry)
  private readonly dialog = inject(Dialog)
  private readonly destroy = inject(DestroyRef)

  constructor() {
    const unregister = this.registry.register(
      'configure',
      (payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.organizationId()) return { success: false }
        const parsed = z.object({ provider: z.string().trim().min(1).max(255) }).safeParse(payload)
        if (!parsed.success) return { success: false }
        void firstValueFrom(
          this.dialog.open(ConnectorDialogLauncherComponent, {
            data: { workspace: this.workspace(), provider: parsed.data.provider },
            backdropClass: 'backdrop-blur-xs-black',
            panelClass: 'xp-overlay-pane-dialog',
            maxWidth: 'calc(100vw - 32px)',
            ariaLabelledBy: 'workspace-connector-dialog-title'
          }).closed
        )
        return { success: true }
      },
      () => this.active()
    )
    const unregisterCustom = this.registry.register(
      'custom',
      async (_payload, context) => {
        if (context.hostType !== 'organization' || context.hostId !== this.organizationId()) return { success: false }
        const { CustomConnectorsDialogComponent } =
          await import('@cloud/app/@shared/connectors/custom-connectors-dialog.component')
        if (this.destroy.destroyed) return { success: false }
        void firstValueFrom(
          this.dialog.open(CustomConnectorsDialogComponent, {
            backdropClass: 'backdrop-blur-xs-black',
            panelClass: 'xp-overlay-pane-dialog',
            maxWidth: 'calc(100vw - 32px)',
            disableClose: true,
            data: { workspaceId: this.workspace().id, canManage: this.workspace().capabilities?.canManage === true }
          }).closed
        )
        return { success: true }
      },
      () => this.active()
    )
    this.destroy.onDestroy(() => {
      unregister()
      unregisterCustom()
    })
  }
}
