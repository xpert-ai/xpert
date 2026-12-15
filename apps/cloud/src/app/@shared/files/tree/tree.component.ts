import { CommonModule } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core'
import {
  cx,
  mergeClasses,
  ZardButtonComponent,
  ZardIconComponent,
  ZardLoaderComponent,
  ZardMenuImports,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import {
  FILE_TREE_SIZE_PRESETS,
  LIBRARY_ICON_COLORS,
  LIBRARY_TREE_PRESET,
  type FileTreeSizeVariants
} from './tree.component.variants'
import { FileTreeNode, flattenFileTree } from './tree.utils'

export type FileTreeUploadKind = 'file' | 'folder'
export type FileTreeSurface = 'card' | 'plain' | 'editor'

@Component({
  standalone: true,
  selector: 'xp-file-tree',
  templateUrl: './tree.component.html',
  styleUrls: ['./tree.component.css'],
  imports: [
    CommonModule,
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    ZardLoaderComponent,
    ...ZardMenuImports,
    ...ZardTooltipImports
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-size]': 'zSize()',
    '[attr.data-surface]': 'surface()'
  }
})
export class FileTreeComponent {
  cx = cx
  readonly zSize = input<FileTreeSizeVariants>('default')
  readonly surface = input<FileTreeSurface>('card')
  readonly title = input<string>('File Tree')
  readonly subtitle = input<string | null>(null)
  readonly hasContext = input(false)
  readonly items = input<FileTreeNode[]>([])
  readonly activePath = input<string | null>(null)
  readonly loading = input(false)
  readonly loadingPaths = input<Set<string>>(new Set())
  readonly canDownload = input(false)
  readonly canDownloadDirectory = input(false)
  readonly canDelete = input(false)
  readonly showRefresh = input(false)
  readonly canUpload = input(false)
  readonly uploadDisabled = input(false)
  readonly uploading = input(false)
  readonly uploadTargetHint = input<string | null>(null)
  readonly downloadingPaths = input<Set<string>>(new Set())
  readonly deletingPaths = input<Set<string>>(new Set())

  readonly emptyTitle = input<string>('No files found yet.')
  readonly emptyHint = input<string>(
    'This item does not expose any files at the current root, or the tree is still loading.'
  )
  readonly selectTitle = input<string>('Select an item')
  readonly selectHint = input<string>('Choose an item to load its file tree.')

  readonly flatItems = computed(() => flattenFileTree(this.items() ?? []))
  readonly library = computed(() => this.surface() === 'plain')
  readonly sizePreset = computed(() => (this.library() ? LIBRARY_TREE_PRESET : FILE_TREE_SIZE_PRESETS[this.zSize()]))
  readonly headerClasses = computed(() =>
    mergeClasses('xp-pane-header flex items-start justify-between gap-3', this.sizePreset().headerPadding)
  )
  readonly bodyClasses = computed(() =>
    mergeClasses('xp-pane-body min-h-0 flex-1 overflow-auto', this.sizePreset().bodyPadding)
  )
  readonly titleClasses = computed(() => mergeClasses('font-semibold text-text-primary', this.sizePreset().titleText))
  readonly subtitleClasses = computed(() => mergeClasses('truncate text-text-tertiary', this.sizePreset().subtitleText))
  readonly toggleClasses = computed(() =>
    mergeClasses(
      'flex shrink-0 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20',
      this.sizePreset().controlSize
    )
  )
  readonly togglePlaceholderClasses = computed(() => mergeClasses('block shrink-0', this.sizePreset().controlSize))
  readonly itemContentClasses = computed(() =>
    mergeClasses('flex min-w-0 flex-1 items-center text-left', this.sizePreset().contentGap)
  )
  readonly uploadActionClasses = computed(() =>
    this.library()
      ? 'text-muted-foreground hover:text-foreground pointer-coarse:size-[44px] [&>z-icon]:size-[16px]'
      : mergeClasses(
          'inline-flex shrink-0 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-hover-bg hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60',
          this.sizePreset().controlSize,
          this.sizePreset().itemText
        )
  )
  readonly emptyTitleClasses = computed(() =>
    mergeClasses('font-semibold text-text-primary', this.sizePreset().emptyTitleText)
  )
  readonly emptyHintClasses = computed(() => mergeClasses('text-text-tertiary', this.sizePreset().emptyHintText))

  readonly fileSelect = output<FileTreeNode>()
  readonly directoryToggle = output<FileTreeNode>()
  readonly fileDownload = output<FileTreeNode>()
  readonly fileDelete = output<FileTreeNode>()
  readonly uploadRequest = output<FileTreeUploadKind>()
  readonly refreshRequest = output<void>()

  isActiveItem(item: FileTreeNode) {
    return this.activePath() === (item.fullPath || item.filePath)
  }

  itemRowClasses(item: FileTreeNode) {
    if (this.library()) {
      return cx(
        'group relative flex items-center rounded-lg transition-colors has-[:focus-visible]:inset-ring-1 has-[:focus-visible]:inset-ring-ring/50',
        this.sizePreset().rowSpacing,
        this.isActiveItem(item) ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-muted'
      )
    }
    return mergeClasses(
      'group relative flex items-center rounded-lg border border-transparent transition-colors hover:bg-hover-bg',
      this.sizePreset().rowSpacing,
      this.isActiveItem(item)
        ? this.surface() === 'editor'
          ? 'bg-text-accent/10'
          : 'border-divider-regular bg-background-default-subtle'
        : ''
    )
  }

  itemLabelClasses(item: FileTreeNode) {
    if (this.library()) {
      return cx('truncate', this.sizePreset().itemText, this.isActiveItem(item) && 'font-medium')
    }
    return mergeClasses(
      'truncate transition-colors',
      this.sizePreset().itemText,
      this.isActiveItem(item)
        ? this.surface() === 'editor'
          ? 'font-medium text-text-accent'
          : 'font-medium text-text-primary'
        : 'text-text-secondary group-hover:text-text-primary'
    )
  }

  itemIconClasses(icon: string) {
    return this.library()
      ? cx('inline-flex size-[20px] shrink-0', LIBRARY_ICON_COLORS[icon] ?? 'text-muted-foreground')
      : cx('shrink-0 text-text-tertiary', this.sizePreset().itemText)
  }

  itemIconType(item: FileTreeNode) {
    if (item.hasChildren) {
      return item.expanded ? 'huge-folder-open' : 'huge-folder'
    }

    const path = (item.fullPath || item.filePath || '').toLowerCase()
    const extension = path.includes('.') ? path.slice(path.lastIndexOf('.') + 1) : path

    if (['md', 'mdx'].includes(extension)) {
      return 'huge-book-open'
    }
    if (['js', 'jsx', 'ts', 'tsx', 'py', 'sh', 'html', 'css', 'xml', 'json', 'yml', 'yaml'].includes(extension)) {
      return 'huge-file-code'
    }
    if (['xls', 'xlsx', 'csv', 'ods'].includes(extension)) {
      return 'huge-file-spreadsheet'
    }
    if (['doc', 'docx', 'odt', 'rtf', 'txt'].includes(extension)) {
      return 'huge-file-text'
    }
    if (extension === 'pdf') {
      return 'huge-file-pdf'
    }
    if (['ppt', 'pptx', 'odp'].includes(extension)) {
      return 'huge-file-presentation'
    }
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(extension)) {
      return 'huge-file-image'
    }
    if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(extension)) {
      return 'huge-file-audio'
    }
    if (['mp4', 'webm', 'mov', 'avi', 'mkv'].includes(extension)) {
      return 'huge-file-video'
    }
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(extension)) {
      return 'huge-file-zip'
    }

    return 'huge-file'
  }

  isDirectoryLoading(filePath: string | null | undefined) {
    return !!filePath && this.loadingPaths().has(filePath)
  }

  isDownloading(filePath: string | null | undefined) {
    return !!filePath && this.downloadingPaths().has(filePath)
  }

  isDeleting(filePath: string | null | undefined) {
    return !!filePath && this.deletingPaths().has(filePath)
  }

  canDownloadItem(item: FileTreeNode) {
    return this.canDownload() && (!item.hasChildren || this.canDownloadDirectory())
  }

  showActions(item: FileTreeNode) {
    return this.canDownloadItem(item) || this.canDelete()
  }

  onItemClick(item: FileTreeNode) {
    this.fileSelect.emit(item)
  }

  onDirectoryToggle(event: MouseEvent, item: FileTreeNode) {
    event.stopPropagation()
    this.directoryToggle.emit(item)
  }

  onFileDownload(event: MouseEvent, item: FileTreeNode) {
    event.stopPropagation()
    this.fileDownload.emit(item)
  }

  onFileDelete(event: MouseEvent, item: FileTreeNode) {
    event.stopPropagation()
    this.fileDelete.emit(item)
  }

  onUploadClick(kind: FileTreeUploadKind) {
    this.uploadRequest.emit(kind)
  }

  onRefreshClick() {
    this.refreshRequest.emit()
  }
}
