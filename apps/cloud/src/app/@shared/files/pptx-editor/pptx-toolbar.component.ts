import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { ZardIconComponent } from '@xpert-ai/headless-ui'
import type { PptxEditorComponent } from './pptx-editor.component'

@Component({
  selector: 'xp-pptx-toolbar',
  imports: [CommonModule, FormsModule, ZardIconComponent],
  templateUrl: './pptx-toolbar.component.html',
  styleUrl: './pptx-toolbar.component.css',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PptxToolbarComponent {
  readonly editor = input.required<PptxEditorComponent>()
}
