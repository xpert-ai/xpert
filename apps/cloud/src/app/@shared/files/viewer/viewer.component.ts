import { HttpClient } from '@angular/common/http'
import { FormsModule } from '@angular/forms'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
  viewChild
} from '@angular/core'
import { ZardIconComponent, ZardSegmentedComponent, XpI18nPipe, XpSpinComponent } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardMenuImports, ZardTooltipImports } from '@xpert-ai/headless-ui'
import { MarkdownModule } from 'ngx-markdown'
import { firstValueFrom } from 'rxjs'
import type { TChatFileElementReference, TFile } from '@xpert-ai/contracts'
import { FileEditorComponent, FileEditorSelection } from '../editor/editor.component'
import { joinMarkdownFrontmatter, splitMarkdownFrontmatter } from '../preview/markdown-frontmatter'
import { FilePreviewContentComponent } from '../preview/file-preview-content.component'
import { createFilePreviewState, toFilePreviewSource } from '../preview/file-preview.utils'
import { clamp, inferTextPreviewSelection, toSelectionElement } from '../preview/preview-selection.utils'
import { MarkdownEditorComponent } from '../markdown-editor/markdown-editor.component'
import { SpreadsheetEditorComponent } from '../spreadsheet-editor/spreadsheet-editor.component'
import { DocxEditorComponent } from '../docx-editor/docx-editor.component'
import { PptxEditorComponent } from '../pptx-editor/pptx-editor.component'

export type FilePanelMode = 'view' | 'edit'
export type FileViewerSurface = 'card' | 'plain' | 'editor'

type FileViewerPreviewSelection = {
  left: number
  top: number
  selection: FileEditorSelection
}

@Component({
  standalone: true,
  selector: 'xp-file-viewer',
  templateUrl: './viewer.component.html',
  styleUrls: ['./viewer.component.css'],
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    ZardSegmentedComponent,
    TranslateModule,
    MarkdownModule,
    XpI18nPipe,
    XpSpinComponent,
    ZardButtonComponent,
    ...ZardMenuImports,
    ...ZardTooltipImports,
    FileEditorComponent,
    MarkdownEditorComponent,
    SpreadsheetEditorComponent,
    DocxEditorComponent,
    PptxEditorComponent,
    FilePreviewContentComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-surface]': 'surface()'
  }
})
export class FileViewerComponent {
  readonly #httpClient = inject(HttpClient)
  readonly #destroyRef = inject(DestroyRef)

  readonly file = input<TFile | null>(null)
  readonly surface = input<FileViewerSurface>('card')
  readonly filePath = input<string | null>(null)
  readonly content = input<string>('')
  readonly loading = input(false)
  readonly saving = input(false)
  readonly readable = input(false)
  readonly editable = input(false)
  readonly markdown = input(false)
  readonly docx = input(false)
  readonly pptx = input(false)
  readonly spreadsheet = input(false)
  readonly documentBuffer = input<ArrayBuffer | null>(null)
  readonly dirty = input(false)
  readonly downloadable = input(false)
  readonly referenceable = input(false)
  readonly previewUrl = input<string | null>(null)
  readonly sideMenuToggleVisible = input(false)
  readonly sideMenuVisible = input(true)
  readonly backVisible = input(true)
  readonly mode = model<FilePanelMode>('view')
  readonly readOnlyHint = input(
    'This file is shown in read-only mode. Only markdown, code, and selected text formats can be edited.'
  )
  readonly unsupportedPreviewTitle = input('This file cannot be previewed here.')
  readonly unsupportedPreviewHint = input(
    'This file is not a text-based format. Download it to inspect the original contents in another app.'
  )

  readonly pathDirectories = computed(() => (this.filePath() ?? '').trim().split('/').filter(Boolean).slice(0, -1))
  readonly displayFileName = computed(() => fileNameFromPath(this.filePath()))
  readonly canReferenceFile = computed(() => this.referenceable() && !!this.filePath())
  readonly previewMode = signal<'preview' | 'code'>('preview')
  readonly previewSource = computed(() =>
    toFilePreviewSource({
      ...(this.file() ?? {}),
      contents:
        this.readable() || this.mode() === 'edit'
          ? this.content()
          : typeof this.file()?.contents === 'string'
            ? this.file()?.contents
            : typeof this.file()?.previewText === 'string'
              ? this.file()?.previewText
              : null,
      filePath: this.filePath() || this.file()?.filePath || null,
      name: this.filePath() || this.file()?.filePath || null,
      previewText: this.file()?.previewText || null,
      url: this.previewUrl() || this.file()?.url || null,
      fileUrl: this.previewUrl() || this.file()?.fileUrl || null
    })
  )
  readonly previewRevision = signal(0)
  readonly previewState = createFilePreviewState(
    this.previewSource,
    (url) => firstValueFrom(this.#httpClient.get(url, { responseType: 'text' })),
    this.previewRevision
  )
  readonly previewKind = this.previewState.previewKind
  readonly previewData = this.previewState.previewData
  readonly previewLoading = this.previewState.previewLoading
  // URL-only artifacts have preview text but no editable workspace document.
  readonly previewReadable = computed(
    () => this.readable() || (this.markdown() && typeof this.previewData().content === 'string')
  )
  readonly previewContent = computed(() =>
    this.markdown() && !this.readable() ? (this.previewData().content ?? '') : this.content()
  )
  readonly markdownParts = computed(() =>
    this.surface() === 'editor'
      ? splitMarkdownFrontmatter(this.previewContent())
      : { header: '', body: this.previewContent() }
  )
  readonly sourceEditing = linkedSignal({ source: this.filePath, computation: () => true })
  readonly metadataExpanded = linkedSignal({ source: this.filePath, computation: () => false })
  readonly canTogglePreview = this.previewState.canTogglePreview
  readonly isPreviewMode = computed(
    () => this.mode() === 'view' && (!this.canTogglePreview() || this.previewMode() === 'preview')
  )
  readonly htmlInspectMode = signal(false)
  readonly showEnhancedPreview = computed(
    () =>
      this.isPreviewMode() &&
      this.previewKind() !== 'unsupported' &&
      !this.markdown() &&
      !this.spreadsheet() &&
      !this.pptx()
  )
  readonly editorReferenceable = computed(
    () =>
      this.referenceable() && this.readable() && !this.markdown() && (this.mode() === 'edit' || !this.isPreviewMode())
  )
  readonly markdownPreviewReferenceable = computed(
    () => this.referenceable() && this.readable() && this.markdown() && this.isPreviewMode()
  )
  readonly documentPreviewReferenceable = computed(
    () => this.referenceable() && this.previewKind() === 'document' && this.isPreviewMode() && !!this.filePath()
  )
  readonly htmlPreviewReferenceable = computed(
    () =>
      this.referenceable() &&
      this.readable() &&
      this.previewKind() === 'html' &&
      this.isPreviewMode() &&
      !!this.filePath()
  )
  readonly previewContentReferenceable = computed(
    () => this.documentPreviewReferenceable() || this.htmlPreviewReferenceable()
  )
  readonly canInspectHtmlPreview = computed(() => {
    const content = this.previewData().content
    return (
      this.htmlPreviewReferenceable() &&
      !this.previewLoading() &&
      typeof content === 'string' &&
      content.trim().length > 0
    )
  })
  readonly #markdownPreviewSelection = signal<FileViewerPreviewSelection | null>(null)
  readonly markdownPreviewReference = computed(() =>
    this.markdownPreviewReferenceable() ? this.#markdownPreviewSelection() : null
  )
  private readonly markdownPreviewHost = viewChild<ElementRef<HTMLElement>>('markdownPreviewHost')
  private readonly markdownEditor = viewChild(MarkdownEditorComponent)
  private readonly spreadsheetEditor = viewChild(SpreadsheetEditorComponent)
  private readonly docxEditor = viewChild(DocxEditorComponent)
  private readonly pptxEditor = viewChild(PptxEditorComponent)

  readonly contentChange = output<string>()
  readonly documentDirtyChange = output<boolean>()
  readonly documentSave = output<File>()
  readonly documentError = output<Error>()
  readonly spreadsheetDirtyChange = output<boolean>()
  readonly pptxDirtyChange = output<boolean>()
  readonly pptxError = output<Error>()
  readonly discard = output<void>()
  readonly save = output<void>()
  readonly refresh = output<void>()
  readonly back = output<void>()
  readonly download = output<void>()
  readonly referenceFile = output<void>()
  readonly referenceElement = output<TChatFileElementReference>()
  readonly referenceSelection = output<FileEditorSelection>()
  readonly sideMenuToggle = output<void>()

  readonly #resetPreviewSelectionEffect = effect(() => {
    this.filePath()
    this.content()
    this.mode()
    this.markdown()
    this.previewKind()
    this.referenceable()
    this.#markdownPreviewSelection.set(null)
  })

  readonly #resetPreviewModeEffect = effect(() => {
    this.filePath()
    this.mode()
    this.previewKind()
    this.previewMode.set('preview')
  })

  readonly #resetHtmlInspectModeEffect = effect(() => {
    this.filePath()
    this.file()
    this.content()
    this.previewUrl()
    this.previewKind()
    this.previewMode()
    this.mode()
    this.previewLoading()
    this.referenceable()
    this.readable()
    this.canInspectHtmlPreview()
    this.htmlInspectMode.set(false)
  })

  constructor() {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return
    }

    const selectionHandler = () => this.updateMarkdownPreviewSelection()
    const clearHandler = () => this.clearMarkdownPreviewSelection()

    document.addEventListener('selectionchange', selectionHandler)
    window.addEventListener('resize', clearHandler)
    window.addEventListener('scroll', clearHandler, true)

    this.#destroyRef.onDestroy(() => {
      document.removeEventListener('selectionchange', selectionHandler)
      window.removeEventListener('resize', clearHandler)
      window.removeEventListener('scroll', clearHandler, true)
    })
  }

  refreshPreview() {
    if (this.markdown() && !this.readable()) this.previewRevision.update((revision) => revision + 1)
    this.refresh.emit()
  }

  emitFileReference() {
    if (!this.canReferenceFile()) {
      return
    }

    this.referenceFile.emit()
  }

  exportSpreadsheetFile(finishEditing = true) {
    const editor = this.spreadsheetEditor()
    if (!editor) {
      throw new Error('Spreadsheet editor is not ready')
    }
    return editor.exportFile(finishEditing)
  }

  async requestMode(value: unknown) {
    if ((value !== 'view' && value !== 'edit') || this.saving()) return
    if (value === 'edit' && !this.editable()) return
    if (value === 'view') await this.finishEditing()
    this.mode.set(value)
  }

  changeMarkdownBody(body: string) {
    this.contentChange.emit(joinMarkdownFrontmatter(this.markdownParts().header, body))
  }

  toggleSourceEditing() {
    this.markdownEditor()?.flushChanges()
    this.sourceEditing.update((source) => !source)
  }

  async finishEditing() {
    this.markdownEditor()?.flushChanges()
    await this.spreadsheetEditor()?.finishEditing()
  }

  exportDocxFile() {
    return this.docxEditor()?.save() ?? Promise.resolve(null)
  }

  reloadDocx() {
    this.docxEditor()?.reload()
  }

  reloadSpreadsheet() {
    return this.spreadsheetEditor()?.reload() ?? Promise.resolve()
  }

  markSpreadsheetSaved() {
    this.spreadsheetEditor()?.markSaved()
  }

  exportPptxFile() {
    return this.pptxEditor()?.save() ?? Promise.resolve(null)
  }

  reloadPptx() {
    this.pptxEditor()?.reload()
  }

  markPptxSaved() {
    this.pptxEditor()?.markSaved()
  }

  toggleHtmlInspectMode() {
    if (!this.canInspectHtmlPreview()) {
      return
    }

    this.htmlInspectMode.update((value) => !value)
  }

  emitMarkdownPreviewReference() {
    const selection = this.#markdownPreviewSelection()?.selection
    if (!selection) {
      return
    }

    this.referenceSelection.emit(selection)
    this.clearBrowserSelection()
    this.clearMarkdownPreviewSelection()
  }

  private updateMarkdownPreviewSelection() {
    if (!this.markdownPreviewReferenceable() || typeof document === 'undefined' || typeof window === 'undefined') {
      this.clearMarkdownPreviewSelection()
      return
    }

    const previewHost = this.markdownPreviewHost()?.nativeElement
    const selection = document.getSelection()
    if (!previewHost || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      this.clearMarkdownPreviewSelection()
      return
    }

    const text = selection.toString().trim()
    if (!text) {
      this.clearMarkdownPreviewSelection()
      return
    }

    const anchorElement = toSelectionElement(selection.anchorNode)
    const focusElement = toSelectionElement(selection.focusNode)
    if (
      !anchorElement ||
      !focusElement ||
      !previewHost.contains(anchorElement) ||
      !previewHost.contains(focusElement)
    ) {
      this.clearMarkdownPreviewSelection()
      return
    }

    const range = selection.getRangeAt(0)
    const rect = range.getBoundingClientRect()
    if (!rect.width && !rect.height) {
      this.clearMarkdownPreviewSelection()
      return
    }

    const inferredSelection = inferMarkdownPreviewSelection(this.content(), text)
    if (!inferredSelection) {
      this.clearMarkdownPreviewSelection()
      return
    }

    const previewRect = previewHost.getBoundingClientRect()
    const left = clamp(
      rect.left + rect.width / 2 - previewRect.left + previewHost.scrollLeft,
      88,
      Math.max(88, previewHost.clientWidth - 88)
    )
    const top = Math.max(48, rect.top - previewRect.top + previewHost.scrollTop - 8)

    this.#markdownPreviewSelection.set({
      left,
      top,
      selection: inferredSelection
    })
  }

  private clearMarkdownPreviewSelection() {
    this.#markdownPreviewSelection.set(null)
  }

  private clearBrowserSelection() {
    if (typeof document === 'undefined') {
      return
    }

    document.getSelection()?.removeAllRanges()
  }

  updatePreviewMode(mode: unknown) {
    this.previewMode.set(mode === 'code' ? 'code' : 'preview')
  }
}

function fileNameFromPath(filePath?: string | null) {
  const normalized = (filePath ?? '').trim()
  return normalized.split('/').pop() || normalized
}

export function inferMarkdownPreviewSelection(content: string, selectedText: string): FileEditorSelection | null {
  return inferTextPreviewSelection(content, selectedText)
}
