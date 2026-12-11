import { Component, computed, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { XpDensityDirective, ZardIconComponent } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'

@Component({
  standalone: true,
  imports: [ZardIconComponent, FormsModule, TranslateModule],
  selector: 'xp-file-icon',
  templateUrl: './icon.component.html',
  styleUrls: ['./icon.component.scss'],
  hostDirectives: [
    {
      directive: XpDensityDirective,
      inputs: ['small', 'large']
    }
  ]
})
export class FileIconComponent {
  readonly icon = computed(() => {
    const icons: Record<string, string> = {
      code: 'huge-file-code',
      zip: 'huge-file-zip',
      xlsx: 'huge-file-spreadsheet',
      xls: 'huge-file-spreadsheet',
      csv: 'huge-file-csv',
      pdf: 'huge-file-pdf',
      doc: 'huge-file-doc',
      docx: 'huge-file-doc',
      ppt: 'huge-file-presentation',
      pptx: 'huge-file-presentation',
      image: 'huge-file-image',
      audio: 'huge-file-audio',
      video: 'huge-file-video'
    }
    return icons[this.fileType()] ?? 'huge-file-text'
  })

  // Inputs
  readonly fileType = input<string>()
  readonly directory = input<boolean>(false)
}
