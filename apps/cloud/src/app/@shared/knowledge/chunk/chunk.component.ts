import { CdkMenuModule } from '@angular/cdk/menu'
import { CommonModule } from '@angular/common'
import { booleanAttribute, Component, computed, effect, input, signal, TemplateRef } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { MarkdownModule } from 'ngx-markdown'
import { DocumentMetadata, IKnowledgeDocumentChunk } from '../../../@core'
import { KnowledgeDocIdComponent } from '../knowledge-doc-id/doc.component'
import { ZardIconComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'
@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    CommonModule,
    CdkMenuModule,
    FormsModule,
    TranslateModule,
    ...ZardTooltipImports,
    MarkdownModule,
    KnowledgeDocIdComponent
  ],
  selector: 'xp-knowledge-chunk',
  templateUrl: 'chunk.component.html',
  styleUrls: ['chunk.component.scss']
})
export class KnowledgeChunkComponent {
  // Inputs
  readonly chunk = input<IKnowledgeDocumentChunk<DocumentMetadata>>()
  readonly index = input<number>()
  readonly sequence = input<number>()
  readonly editable = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })
  readonly preview = input<boolean>()
  readonly footerTemplate = input<TemplateRef<{
    $implicit: IKnowledgeDocumentChunk<DocumentMetadata>
    label?: string
  }> | null>(null)
  readonly showMetadata = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  // States
  readonly expanded = signal(false)
  readonly _preview = signal(false)

  readonly enabled = computed(() => this.chunk()?.metadata?.enabled ?? true)
  readonly children = computed(() => this.chunk()?.children || this.chunk()?.metadata?.children)
  readonly document = computed(() => this.chunk()?.document)
  // Prefer the persisted document-order index so chunk labels stay stable after sorting/filtering.
  readonly displayIndex = computed(() => {
    const sequence = this.sequence()
    if (Number.isFinite(sequence) && sequence > 0) {
      return sequence
    }

    const chunkIndex = this.chunk()?.metadata?.chunkIndex
    if (Number.isFinite(chunkIndex)) {
      return chunkIndex + 1
    }

    return (this.index() ?? 0) + 1
  })

  constructor() {
    effect(() => {
      this._preview.set(this.preview())
    })
  }

  togglePreview() {
    this._preview.update((state) => !state)
  }
}
