import { Dialog, type DialogRef } from '@angular/cdk/dialog'
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardIconComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'
import type { ConnectorCatalogComponent } from './connector-catalog.component'

@Component({
  selector: 'xp-connector-tools',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule, ZardButtonComponent, ZardIconComponent, ...ZardTooltipImports],
  host: { class: 'flex min-w-0 items-center gap-2' },
  template: `
    <button
      z-button
      zType="ghost"
      zSize="icon"
      type="button"
      data-connector-action="refresh"
      [zDisabled]="catalog().loading() || !catalog().workspaceId()"
      [zTooltip]="'XP.Xpert.RefreshConnectorsTooltip' | translate"
      [attr.aria-label]="'XP.ACTIONS.Refresh' | translate"
      (click)="catalog().refresh()"
    >
      <z-icon zType="huge-refresh" [class.animate-spin]="catalog().loading()" />
    </button>
    <button
      z-button
      type="button"
      zType="outline"
      zSize="lg"
      [zDisabled]="!catalog().workspaceId()"
      (click)="openCustomConnectors()"
    >
      <z-icon zType="huge-add" zSize="sm" />
      {{ 'XP.Xpert.CustomConnector' | translate }}
    </button>
  `
})
export class ConnectorToolsComponent {
  readonly catalog = input.required<ConnectorCatalogComponent>()
  readonly #dialog = inject(Dialog)
  readonly #destroy = inject(DestroyRef)
  #custom?: DialogRef<unknown>

  constructor() {
    effect((onCleanup) => {
      this.catalog().workspaceId()
      onCleanup(() => this.#custom?.close())
    })
  }

  async openCustomConnectors() {
    const workspaceId = this.catalog().workspaceId()
    if (!workspaceId) return
    const { CustomConnectorsDialogComponent } = await import('./custom-connectors-dialog.component')
    if (this.#destroy.destroyed || workspaceId !== this.catalog().workspaceId() || this.#custom) return
    this.#custom = this.#dialog.open<unknown>(CustomConnectorsDialogComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      disableClose: true,
      data: { workspaceId, canManage: this.catalog().canManageWorkspace() }
    })
    this.#custom.closed.subscribe(() => (this.#custom = undefined))
  }
}
