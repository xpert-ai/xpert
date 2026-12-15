import { CommonModule } from '@angular/common'
import { Component, computed, inject, input, model } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { catchError, of } from 'rxjs'
import { BUILTIN_KNOWLEDGE_FILE_TYPES, knowledgeUploadFileTypes } from '@xpert-ai/contracts'
import { KnowledgebaseService, KnowledgeFileUploader } from '@cloud/app/@core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardIconComponent, ZardButtonComponent, ZardProgressBarComponent } from '@xpert-ai/headless-ui'

@Component({
  standalone: true,
  imports: [ZardIconComponent, CommonModule, TranslateModule, ZardButtonComponent, ZardProgressBarComponent],
  selector: 'xp-knowledge-local-file',
  templateUrl: 'local-file.component.html',
  styleUrls: ['local-file.component.scss']
})
export class KnowledgeLocalFileComponent {
  readonly kbAPI = inject(KnowledgebaseService)

  // Inputs
  readonly knowledgebaseId = input.required<string>()
  readonly files = model<KnowledgeFileUploader[]>([])
  readonly parentId = input<string>(null)
  readonly path = input<string>(null)
  readonly accepts = input<string[]>(null)

  readonly selected = model<KnowledgeFileUploader | null>(null)

  // Installed transformer metadata supplies plugin formats; explicit caller accepts still wins.
  readonly parsers = toSignal(this.kbAPI.documentTransformerStrategies$.pipe(catchError(() => of([]))), {
    initialValue: []
  })
  readonly extensions = computed(() =>
    knowledgeUploadFileTypes(
      [
        ...BUILTIN_KNOWLEDGE_FILE_TYPES,
        'txt',
        'markdown',
        'mdx',
        'pdf',
        'html',
        'xlsx',
        'xls',
        'docx',
        'pptx',
        'csv',
        'epub',
        'md',
        'htm',
        'odt',
        'odp',
        'ods'
      ],
      this.parsers().map((parser) => parser.meta),
      this.accepts()
    )
  )
  readonly extensionStr = computed(() => this.extensions().join(', '))
  readonly acceptsStr = computed(() =>
    this.accepts()?.length
      ? this.accepts().join(', ')
      : this.extensions()
          .map((type) => `.${type}`)
          .join(', ')
  )

  // Handle file input (from drag or select)
  handleFiles(selectedFiles: FileList | null) {
    if (!selectedFiles) return
    const newFiles: KnowledgeFileUploader[] = Array.from(selectedFiles).map((file) => {
      const uploader = new KnowledgeFileUploader(this.knowledgebaseId(), this.kbAPI, file, {
        parentId: this.parentId(),
        path: this.path()
      })
      uploader.upload()
      return uploader
    })
    this.files.update((prev) => [...prev, ...newFiles])
  }

  // Drag & drop events
  onDrop(event: DragEvent) {
    event.preventDefault()
    if (event.dataTransfer?.files) {
      this.handleFiles(event.dataTransfer.files)
    }
  }

  onDragOver(event: DragEvent) {
    event.preventDefault()
  }

  // Remove file
  removeFile(index: number) {
    if (this.selected() === this.files()[index]) this.selected.set(null)
    this.files.update((prev) => prev.filter((_, i) => i !== index))
  }
}
