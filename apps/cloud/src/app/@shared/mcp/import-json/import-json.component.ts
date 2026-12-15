import {
  ZardCheckboxComponent,
  ZardIconComponent,
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardInputDirective
} from '@xpert-ai/headless-ui'
import { Dialog, DialogRef, DIALOG_DATA } from '@angular/cdk/dialog'
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { ImportRow, parseMcpImport } from './mcp-import'
import { TXpertMCPManageComponentRet, XpertMCPManageComponent } from '../manage/manage.component'

@Component({
  standalone: true,
  selector: 'xp-mcp-import-json',
  imports: [
    ZardCheckboxComponent,
    ZardIconComponent,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardInputDirective,
    FormsModule,
    TranslateModule
  ],
  templateUrl: './import-json.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MCPImportJsonComponent {
  readonly #ref = inject(DialogRef<boolean>)
  readonly #dialog = inject(Dialog)
  readonly data = inject<{ workspaceId: string; names: string[] }>(DIALOG_DATA)
  readonly value = signal('')
  readonly rows = signal<ImportRow[]>([])
  readonly selected = signal<string[]>([])
  readonly saved = signal<string[]>([])
  readonly skipped = signal<string[]>([])
  readonly error = signal(false)
  readonly pending = signal(false)
  readonly queue = computed(() =>
    this.rows().filter((row) => row.toolset && this.selected().includes(row.name) && !this.saved().includes(row.name))
  )

  toggle(name: string, on: boolean) {
    this.selected.update((items) => (on ? [...items, name] : items.filter((n) => n !== name)))
  }
  preview() {
    try {
      const rows = parseMcpImport(this.value())
      this.error.set(false)
      this.rows.set(rows)
      this.selected.set(rows.filter((r) => r.toolset && !this.data.names.includes(r.name)).map((r) => r.name))
    } catch {
      this.error.set(true)
    }
  }
  async configure() {
    if (this.pending()) return
    this.pending.set(true)
    try {
      for (const row of this.queue()) {
        const result = await firstValueFrom(
          this.#dialog.open<TXpertMCPManageComponentRet>(XpertMCPManageComponent, {
            backdropClass: 'backdrop-blur-xs-black',
            panelClass: 'xp-overlay-pane-dialog',
            maxWidth: 'calc(100vw - 32px)',
            disableClose: true,
            data: { workspaceId: this.data.workspaceId, toolset: row.toolset }
          }).closed
        )
        if (result?.saved) this.saved.update((names) => [...names, row.name])
        else this.skipped.update((names) => [...new Set([...names, row.name])])
      }
      if (this.saved().length === this.rows().length) this.close()
    } finally {
      this.pending.set(false)
    }
  }
  close() {
    this.#ref.close(this.saved().length > 0)
  }
}
