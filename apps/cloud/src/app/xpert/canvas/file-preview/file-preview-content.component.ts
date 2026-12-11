import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core'
import { ZardIconComponent, SafePipe } from '@xpert-ai/headless-ui'
import { XpSpinComponent, XpTableComponent } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { MarkdownModule } from 'ngx-markdown'
import { CanvasFilePreviewKind, CanvasSpreadsheetPreview } from './file-preview.utils'

@Component({
  standalone: true,
  selector: 'chat-canvas-file-preview-content',
  templateUrl: './file-preview-content.component.html',
  imports: [ZardIconComponent, TranslateModule, MarkdownModule, SafePipe, XpSpinComponent, XpTableComponent],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChatCanvasFilePreviewContentComponent {
  readonly previewKind = input<CanvasFilePreviewKind>('unsupported')
  readonly content = input<string | null>(null)
  readonly downloadable = input(false)
  readonly error = input<string | null>(null)
  readonly fileName = input<string>('')
  readonly loading = input(false)
  readonly spreadsheet = input<CanvasSpreadsheetPreview | null>(null)
  readonly url = input<string | null>(null)

  readonly download = output<void>()

  readonly selectedSheetIndex = signal(0)
  readonly activeSheet = computed(() => this.spreadsheet()?.sheets[this.selectedSheetIndex()] ?? null)
  readonly showUnsupportedState = computed(
    () =>
      !this.loading() &&
      (this.previewKind() === 'unsupported' ||
        !!this.error() ||
        (this.previewKind() === 'spreadsheet' && !this.activeSheet()))
  )

  readonly #resetSheetSelectionEffect = effect(() => {
    this.spreadsheet()
    this.selectedSheetIndex.set(0)
  })
}
