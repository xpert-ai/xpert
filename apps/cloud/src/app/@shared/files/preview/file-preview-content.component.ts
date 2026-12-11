import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild
} from '@angular/core'
import { ZardIconComponent, XpSpinComponent, XpTableComponent } from '@xpert-ai/headless-ui'
import type { TChatFileElementReference } from '@xpert-ai/contracts'
import { TranslateModule } from '@ngx-translate/core'
import { MarkdownModule } from 'ngx-markdown'
import { FileEditorSelection } from '../editor/editor.component'
import { FileDocxPreviewComponent } from './file-docx-preview.component'
import { FileHtmlPreviewComponent } from './file-html-preview.component'
import { FilePdfPreviewComponent } from './file-pdf-preview.component'
import { FilePreviewKind, SpreadsheetPreview } from './file-preview.utils'
import { clamp, inferTextPreviewSelection, toSelectionElement } from './preview-selection.utils'

type FilePreviewReferenceSelection = {
  left: number
  top: number
  selection: FileEditorSelection
}

@Component({
  standalone: true,
  selector: 'xp-file-preview-content',
  templateUrl: './file-preview-content.component.html',
  imports: [
    ZardIconComponent,
    TranslateModule,
    MarkdownModule,
    XpSpinComponent,
    XpTableComponent,
    FileDocxPreviewComponent,
    FileHtmlPreviewComponent,
    FilePdfPreviewComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class FilePreviewContentComponent {
  readonly #destroyRef = inject(DestroyRef)

  readonly previewKind = input<FilePreviewKind>('unsupported')
  readonly content = input<string | null>(null)
  readonly documentBlob = input<Blob | null>(null)
  readonly downloadable = input(false)
  readonly error = input<string | null>(null)
  readonly filePath = input<string | null>(null)
  readonly fileName = input<string>('')
  readonly loading = input(false)
  readonly referenceable = input(false)
  readonly spreadsheet = input<SpreadsheetPreview | null>(null)
  readonly url = input<string | null>(null)
  readonly htmlInspectMode = input(false)

  readonly download = output<void>()
  readonly fileElementReference = output<TChatFileElementReference>()
  readonly htmlInspectModeChange = output<boolean>()
  readonly referenceSelection = output<FileEditorSelection>()

  readonly hasDocumentBlob = computed(() => this.previewKind() === 'document' && !!this.documentBlob())
  readonly documentPreviewReferenceable = computed(
    () => this.referenceable() && this.previewKind() === 'document' && !this.loading()
  )
  readonly selectedSheetIndex = signal(0)
  readonly documentPreviewSelection = signal<FilePreviewReferenceSelection | null>(null)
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

  readonly #resetDocumentSelectionEffect = effect(() => {
    this.previewKind()
    this.content()
    this.documentBlob()
    this.loading()
    this.referenceable()
    this.documentPreviewSelection.set(null)
  })

  private readonly documentPreviewHost = viewChild<ElementRef<HTMLElement>>('documentPreviewHost')
  private readonly documentPreviewBody = viewChild<ElementRef<HTMLElement>>('documentPreviewBody')

  constructor() {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return
    }

    const selectionHandler = () => this.updateDocumentPreviewSelection()
    const clearHandler = () => this.clearDocumentPreviewSelection()

    document.addEventListener('selectionchange', selectionHandler)
    window.addEventListener('resize', clearHandler)
    window.addEventListener('scroll', clearHandler, true)

    this.#destroyRef.onDestroy(() => {
      document.removeEventListener('selectionchange', selectionHandler)
      window.removeEventListener('resize', clearHandler)
      window.removeEventListener('scroll', clearHandler, true)
    })
  }

  emitDocumentReferenceSelection() {
    const selection = this.documentPreviewSelection()?.selection
    if (!selection) {
      return
    }

    this.referenceSelection.emit(selection)
    this.clearBrowserSelection()
    this.clearDocumentPreviewSelection()
  }

  private updateDocumentPreviewSelection() {
    if (!this.documentPreviewReferenceable() || typeof document === 'undefined') {
      this.clearDocumentPreviewSelection()
      return
    }

    const host = this.documentPreviewHost()?.nativeElement
    const body = this.documentPreviewBody()?.nativeElement
    const selection = document.getSelection()
    if (!host || !body || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      this.clearDocumentPreviewSelection()
      return
    }

    const text = selection.toString().trim()
    if (!text) {
      this.clearDocumentPreviewSelection()
      return
    }

    const anchorElement = toSelectionElement(selection.anchorNode)
    const focusElement = toSelectionElement(selection.focusNode)
    if (!anchorElement || !focusElement || !body.contains(anchorElement) || !body.contains(focusElement)) {
      this.clearDocumentPreviewSelection()
      return
    }

    const range = selection.getRangeAt(0)
    const rect = range.getBoundingClientRect()
    if (!rect.width && !rect.height) {
      this.clearDocumentPreviewSelection()
      return
    }

    const referenceText = this.resolveDocumentReferenceText(body)
    const inferredSelection = inferTextPreviewSelection(referenceText, text)
    if (!inferredSelection) {
      this.clearDocumentPreviewSelection()
      return
    }

    const hostRect = host.getBoundingClientRect()
    const left = clamp(
      rect.left + rect.width / 2 - hostRect.left + host.scrollLeft,
      88,
      Math.max(88, host.clientWidth - 88)
    )
    const top = Math.max(48, rect.top - hostRect.top + host.scrollTop - 8)

    this.documentPreviewSelection.set({
      left,
      top,
      selection: inferredSelection
    })
  }

  private resolveDocumentReferenceText(body: HTMLElement) {
    const content = this.content()
    if (content?.trim()) {
      return content
    }

    return body.innerText || body.textContent || ''
  }

  private clearDocumentPreviewSelection() {
    this.documentPreviewSelection.set(null)
  }

  private clearBrowserSelection() {
    if (typeof document === 'undefined') {
      return
    }

    const selection = document.getSelection()
    if (selection && typeof selection.removeAllRanges === 'function') {
      selection.removeAllRanges()
    }
  }
}
