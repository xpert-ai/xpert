import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core'
import { Dialog } from '@angular/cdk/dialog'
import { TranslateModule } from '@ngx-translate/core'
import { RouterLink } from '@angular/router'
import { CommonModule } from '@angular/common'
import { ZardButtonComponent, ZardIconComponent, ZardSelectImports, ZardTabsImports } from '@xpert-ai/headless-ui'
import type { ZardSelectValue } from '@xpert-ai/headless-ui'
import type { PipelineTemplateVersion, PipelineTemplateProjects } from '@xpert-ai/contracts'
import { PipelineTemplateManagementService } from '@cloud/app/@core/services/pipeline-template-management.service'
import { injectActiveScope } from '@cloud/app/@core/state'
import { injectLanguage } from '@cloud/app/@core/providers/translate'
import { getErrorMessage } from '@cloud/app/@core'
import { fileDifference } from './file-difference'
import { PipelineWorkareaDialogComponent } from './pipeline-workarea-dialog.component'

/** Resource detail for one Pipeline template contained in an Agent plugin package. */
@Component({
  standalone: true,
  selector: 'xp-pipeline-template-detail',
  imports: [
    CommonModule,
    TranslateModule,
    RouterLink,
    ZardButtonComponent,
    ZardIconComponent,
    ZardSelectImports,
    ...ZardTabsImports
  ],
  templateUrl: './pipeline-template-detail.component.html'
})
export class PipelineTemplateDetailComponent {
  readonly packageName = input.required<string>()
  readonly templateKey = input.required<string>()
  /** Package version shown when the template is opened; defaults to the current published version. */
  readonly packageId = input<string>()
  readonly back = output<void>()
  private readonly api = inject(PipelineTemplateManagementService)
  private readonly scope = injectActiveScope()
  private readonly dialog = inject(Dialog)
  readonly language = injectLanguage()
  readonly items = signal<PipelineTemplateVersion[]>([])
  readonly destinations = signal<PipelineTemplateProjects>({ projects: [], usages: [] })
  readonly selected = signal<PipelineTemplateVersion | null>(null)
  readonly comparison = signal('')
  readonly file = signal('')
  readonly contents = signal('')
  readonly previous = signal<string | null>(null)
  readonly loading = signal(false)
  readonly error = signal('')
  readonly detailTab = signal<'overview' | 'files'>('overview')
  readonly fileLoading = signal(false)
  private generation = 0
  private fileGeneration = 0
  readonly difference = computed(() => fileDifference(this.previous() ?? '', this.contents()))
  readonly value = (value: ZardSelectValue | ZardSelectValue[]) => (typeof value === 'string' ? value : '')
  readonly versionOptions = computed(() =>
    this.items().filter((i) => i.packageName === this.packageName() && i.reference.key === this.templateKey())
  )
  readonly versions = computed(() => this.versionOptions().filter((i) => this.key(i) !== this.key(this.selected())))
  readonly filePaths = computed(() => [
    ...new Set([
      ...(this.selected()?.files ?? []),
      ...(this.versions().find((v) => this.key(v) === this.comparison())?.files ?? [])
    ])
  ])
  readonly usages = computed(() => {
    const matching = this.destinations().usages.filter(
      (u) =>
        u.reference.bindingId === this.selected()?.reference.bindingId &&
        u.reference.key === this.selected()?.reference.key
    )
    return [...new Map(matching.map((usage) => [usage.projectId, usage])).values()]
  })
  readonly title = (item: PipelineTemplateVersion) =>
    typeof item.declaration.title === 'string'
      ? item.declaration.title
      : this.language().startsWith('zh')
        ? item.declaration.title.zh_Hans || item.declaration.title.en_US
        : item.declaration.title.en_US
  readonly key = (item?: PipelineTemplateVersion | null) =>
    item ? `${item.reference.bindingId}:${item.reference.key}` : ''
  readonly projectName = (id: string) => this.destinations().projects.find((p) => p.id === id)?.name || id
  constructor() {
    effect(() => {
      this.scope()
      this.packageName()
      this.templateKey()
      untracked(() => {
        this.generation++
        this.fileGeneration++
        this.items.set([])
        this.selected.set(null)
        this.destinations.set({ projects: [], usages: [] })
        this.fileLoading.set(false)
        void this.refresh()
      })
    })
    inject(DestroyRef).onDestroy(() => {
      this.generation++
      this.fileGeneration++
    })
  }
  async refresh() {
    const generation = ++this.generation
    this.loading.set(true)
    this.error.set('')
    try {
      const [items, destinations] = await Promise.all([this.api.list(), this.api.projects()])
      if (generation !== this.generation) return
      this.items.set(items)
      this.destinations.set(destinations)
      const versions = this.versionOptions()
      const key = this.key(this.selected())
      const next =
        versions.find((i) => this.key(i) === key) ??
        versions.find((i) => i.packageId === this.packageId()) ??
        versions.find((i) => i.current) ??
        versions[0]
      if (next) this.select(next, true)
      else this.selected.set(null)
    } catch (e) {
      if (generation === this.generation) this.error.set(getErrorMessage(e))
    } finally {
      if (generation === this.generation) this.loading.set(false)
    }
  }
  select(item: PipelineTemplateVersion, keepTab = false) {
    this.fileGeneration++
    this.selected.set(item)
    this.comparison.set('')
    this.file.set('')
    this.contents.set('')
    this.previous.set(null)
    this.error.set('')
    this.fileLoading.set(false)
    if (!keepTab) this.detailTab.set('overview')
    if (this.detailTab() === 'files') void this.read(item.files[0])
  }
  selectVersion(key: string) {
    const item = this.versionOptions().find((version) => this.key(version) === key)
    if (item) this.select(item, true)
  }
  showDetail(tab: 'overview' | 'files') {
    this.detailTab.set(tab)
    if (tab === 'files' && !this.file()) void this.read(this.selected()?.files[0])
  }
  openCopy() {
    const item = this.selected()
    if (!item?.enabled) return
    this.dialog.open(PipelineWorkareaDialogComponent, {
      data: { mode: 'copy', item, title: this.title(item) },
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 2rem)',
      ariaLabelledBy: 'pipeline-workarea-heading',
      ariaDescribedBy: 'pipeline-workarea-description',
      restoreFocus: true
    })
  }
  async read(path?: string) {
    const item = this.selected(),
      generation = ++this.fileGeneration
    if (!item || !path) return
    this.file.set(path)
    this.contents.set('')
    this.previous.set(null)
    this.error.set('')
    this.fileLoading.set(true)
    try {
      const comparison = this.versions().find((v) => this.key(v) === this.comparison())
      const [content, previous] = await Promise.all([
        item.files.includes(path) ? this.api.file(item.reference, path) : Promise.resolve({ content: '', path }),
        comparison?.files.includes(path) ? this.api.file(comparison.reference, path) : Promise.resolve(null)
      ])
      if (generation !== this.fileGeneration) return
      this.contents.set(content.content)
      this.previous.set(previous?.content ?? (comparison ? '' : null))
    } catch (e) {
      if (generation === this.fileGeneration) this.error.set(getErrorMessage(e))
    } finally {
      if (generation === this.fileGeneration) this.fileLoading.set(false)
    }
  }
  compare(key: string) {
    this.comparison.set(key)
    void this.read(this.file())
  }
}
