import { CommonModule } from '@angular/common'
import { Component, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { ZardIconComponent, XpSpinComponent } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'

@Component({
  standalone: true,
  selector: 'xp-knowledge-file-system',
  templateUrl: './file-system.component.html',
  styleUrl: './file-system.component.scss',
  imports: [ZardIconComponent, CommonModule, FormsModule, TranslateModule, XpSpinComponent]
})
export class KnowledgeFileSystemComponent {
  readonly items = input<FileSystemItem[]>()

  toggleDirectory(item: FileSystemItem) {
    if (item.metadata.type === 'directory') {
      item.expanded = !item.expanded
    }
  }
}

export interface FileMetadata {
  path: string
  size: number
  lastModified: string
  type: 'file' | 'directory'
  source: string
  name: string
}

export interface FileSystemItem {
  pageContent: string
  metadata: FileMetadata
  children?: FileSystemItem[]
  expanded?: boolean
}
