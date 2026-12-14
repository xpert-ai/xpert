import { SkillReadmeComponent } from './skill-readme.component'
import {
  installMethods,
  skillInitials,
  skillTone,
  skillSource,
  type InstallMethod,
  type SkillSource
} from './skill-library'
import {
  OverlayAnimation1,
  XpDialogFrameImports,
  XpSpinComponent,
  ZardBadgeComponent,
  ZardButtonComponent,
  ZardCardImports,
  ZardCheckboxComponent,
  ZardEmptyComponent,
  ZardIconComponent,
  ZardMenuImports,
  ZardSearchInputComponent,
  injectConfirmDelete
} from '@xpert-ai/headless-ui'
import { onWorkspaceLaunch } from '../workspace-launch'
import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  model,
  linkedSignal,
  untracked,
  signal,
  TemplateRef,
  viewChild
} from '@angular/core'
import { rxResource } from '@angular/core/rxjs-interop'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { injectLanguage } from '@cloud/app/@core/providers/translate'
import {
  FileWorkbenchComponent,
  FileWorkbenchDownloadPayload,
  FileWorkbenchFileDeleter,
  FileWorkbenchFileDownloader,
  FileWorkbenchFileLoader,
  FileWorkbenchFilesLoader,
  FileWorkbenchFileSaver,
  FileWorkbenchFileUploader
} from '@cloud/app/@shared/files'
import {
  XpertGithubSkillInstallComponent,
  XpertSkillIndexesComponent,
  XpertSkillRepositoriesComponent
} from '@cloud/app/@shared/skills'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { resolveI18nText } from '@xpert-ai/contracts'
import { EMPTY, catchError, firstValueFrom, forkJoin, of, take, throwIfEmpty } from 'rxjs'
import { getErrorMessage, injectSkillPackageAPI, injectToastr } from '../../../../@core'
import { PageLeaveService } from '../../../../@core/services/page-leave.service'
import type { IconDefinition, ISkillPackage, ISkillRepository, ISkillRepositoryIndex } from '../../../../@core'
import { XpertAssistantFacade } from '../../assistant-shell/assistant.facade'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { XpertSkillUploadDialogComponent } from './skill-upload-dialog.component'

@Component({
  standalone: true,
  imports: [
    SkillReadmeComponent,
    ...ZardMenuImports,
    ZardEmptyComponent,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    XpSpinComponent,
    FileWorkbenchComponent,
    XpertGithubSkillInstallComponent,
    XpertSkillRepositoriesComponent,
    XpertSkillIndexesComponent,
    IconComponent,
    ZardBadgeComponent,
    ZardButtonComponent,
    ZardCheckboxComponent,
    ZardIconComponent,
    ZardSearchInputComponent,
    ...ZardCardImports,
    ...XpDialogFrameImports
  ],
  selector: 'xp-workspace-skills',
  templateUrl: './skills.component.html',
  styleUrls: ['skills.component.css'],
  animations: [OverlayAnimation1],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceSkillsComponent {
  readonly installMethods = installMethods
  readonly skillSource = skillSource
  readonly visibilityKeys = {
    private: 'XP.Skill.PrivateVisibility',
    team: 'XP.Skill.TeamVisibility',
    tenant: 'XP.Xpert.TenantShared'
  } as const
  readonly sourceOptions = {
    github: { icon: 'ri-github-fill', labelKey: 'XP.Skill.GithubSource' },
    local: { icon: 'huge-file-zip', labelKey: 'XP.Skill.LocalAuthor' },
    repository: { icon: 'huge-layers', labelKey: 'XP.Skill.RepositorySource' },
    embedded: { icon: 'huge-box', labelKey: 'XP.Skill.OtherSources' }
  } as const
  readonly formatDialog = viewChild.required<TemplateRef<unknown>>('formatDialog')
  readonly view = signal<'list' | 'grid'>('list')
  readonly showDetail = signal(false)
  readonly #editorWorkspaceId = signal<string | null>(null)
  readonly showFiles = computed(() => !!this.#editorWorkspaceId())
  readonly workbenchPane = signal<'tree' | 'file'>('tree')
  readonly filter = signal<SkillSource | null>(null)
  readonly sources = computed(() => Array.from(new Set(this.skills().map(skillSource))))
  readonly batch = signal(false)
  readonly managing = computed(() => this.batch() && this.canWrite())

  readonly skillInitials = skillInitials
  readonly workspaceId = computed(() => this.workspace()?.id)

  readonly #translate = inject(TranslateService)
  readonly #language = injectLanguage()
  readonly #dialog = inject(Dialog)
  readonly #toastr = injectToastr()
  readonly #assistantFacade = inject(XpertAssistantFacade, { optional: true })
  readonly homeComponent = inject(XpertWorkspaceHomeComponent)
  readonly skillPackageAPI = injectSkillPackageAPI()
  readonly confirmDelete = injectConfirmDelete()
  readonly #compactNumber = computed(
    () =>
      new Intl.NumberFormat(this.#language(), {
        notation: 'compact',
        maximumFractionDigits: 1
      })
  )

  readonly registerRepositoryDialog = viewChild<TemplateRef<unknown>>('registerRepositoryDialog')
  readonly githubInstallDialog = viewChild<TemplateRef<unknown>>('githubInstallDialog')
  readonly fileWorkbench = viewChild(FileWorkbenchComponent)

  readonly workspace = this.homeComponent.workspace
  readonly canWrite = this.homeComponent.canWriteWorkspace

  constructor() {
    inject(PageLeaveService).register(() => this.confirmLeave(), inject(DestroyRef))
    onWorkspaceLaunch(this.homeComponent, 'skills', {
      create: () => this.openUploadDialog(),
      items: () => this.skills(),
      open: (item) => this.#pendingAssistantSkillId.set(item.id)
    })
  }
  readonly #skillsResource = rxResource({
    params: () => this.workspaceId() || undefined,
    stream: ({ params: workspaceId }) =>
      this.skillPackageAPI.getAllByWorkspace(workspaceId, {
        relations: ['skillIndex', 'skillIndex.repository']
      })
  })

  readonly #loading = signal(false)
  readonly loading = computed(() => this.#skillsResource.isLoading() || this.#loading())
  readonly listError = this.#skillsResource.error
  readonly skills = computed(() => (this.#skillsResource.hasValue() ? (this.#skillsResource.value().items ?? []) : []))
  readonly search = model<string>('')
  readonly selectedRepository = model<ISkillRepository | null>(null)
  readonly selectedSkillIds = linkedSignal(() => {
    this.search()
    this.filter()
    this.managing()
    this.workspaceId()
    return new Set<string>()
  })
  readonly activeSkillId = signal<string | null>(null)
  readonly downloadingSkillIds = signal<Set<string>>(new Set())
  readonly #pendingAssistantSkillId = signal<string | null>(null)
  readonly activeSkill = computed(() => {
    if (this.showFiles() && this.#editorWorkspaceId() !== this.workspaceId()) return null
    return this.skills().find((skill) => skill.id && skill.id === this.activeSkillId()) ?? null
  })
  readonly filteredSkills = computed(() => {
    const term = this.search().trim().toLowerCase()
    const source = this.filter()
    const skills = source ? this.skills().filter((skill) => skillSource(skill) === source) : this.skills()
    if (!term) return skills
    return skills.filter((skill) =>
      [
        skill.name,
        this.displayName(skill),
        this.skillSummary(skill),
        this.repositoryLabel(skill),
        this.providerLabel(skill),
        this.publisherLabel(skill),
        ...(skill.metadata?.tags ?? []),
        skill.skillIndex?.skillId,
        skill.packagePath
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term)
    )
  })
  readonly selectedSkills = computed(() =>
    this.filteredSkills().filter((skill) => skill.id && this.selectedSkillIds().has(skill.id))
  )
  readonly allSelected = computed(
    () => this.filteredSkills().length > 0 && this.selectedSkills().length === this.filteredSkills().length
  )
  readonly partialSelected = computed(() => !!this.selectedSkills().length && !this.allSelected())

  readonly #resetWorkspace = effect(() => {
    const workspaceId = this.workspaceId()
    this.#pendingAssistantSkillId.set(null)
    this.resetFilters()
    this.batch.set(false)
    this.showDetail.set(false)
    // The workspace can also change outside a router transition (e.g. membership updates).
    untracked(() => {
      if (this.showFiles() && this.#editorWorkspaceId() !== workspaceId) void this.backToSkills()
    })
  })

  readonly registering = signal(false)
  #registerDialogRef: DialogRef<unknown, unknown> | null = null
  #githubInstallDialogRef: DialogRef<unknown, unknown> | null = null
  #lastAssistantSkillRefreshKey: string | null = null

  readonly #refreshFromAssistantTool = effect(() => {
    const refreshEvent = this.#assistantFacade?.workspaceSkillRefresh()
    const workspaceId = this.workspace()?.id
    if (!refreshEvent || !workspaceId || refreshEvent.workspaceId !== workspaceId) {
      return
    }
    const refreshKey = `${workspaceId}:${refreshEvent.nonce}`
    if (refreshKey === this.#lastAssistantSkillRefreshKey) {
      return
    }

    this.#lastAssistantSkillRefreshKey = refreshKey
    if (refreshEvent.skillId && refreshEvent.operation !== 'deleted') {
      this.#pendingAssistantSkillId.set(refreshEvent.skillId)
    }
    this.#skillsResource.reload()
  })

  readonly #selectAssistantToolSkill = effect(() => {
    const pendingSkillId = this.#pendingAssistantSkillId()
    if (!pendingSkillId) {
      return
    }

    const skill = this.skills().find((item) => item.id === pendingSkillId)
    if (!skill) {
      return
    }

    this.#pendingAssistantSkillId.set(null)
    untracked(() => {
      // A background refresh must never replace a file being edited.
      if (this.showFiles()) return
      this.focusSkill(pendingSkillId)
    })
  })

  private fileContext() {
    const workspaceId = this.#editorWorkspaceId()
    const skillId = this.activeSkillId()
    if (!workspaceId || workspaceId !== this.workspaceId() || !skillId) {
      throw new Error(this.#translate.instant('XP.Skill.ActiveSkillRequired'))
    }
    return { workspaceId, skillId }
  }

  readonly loadActiveSkillFiles: FileWorkbenchFilesLoader = (path?: string) => {
    const { workspaceId, skillId } = this.fileContext()
    return this.skillPackageAPI.getFiles(workspaceId, skillId, path)
  }

  readonly loadActiveSkillFile: FileWorkbenchFileLoader = (path: string) => {
    const { workspaceId, skillId } = this.fileContext()
    return this.skillPackageAPI.getFile(workspaceId, skillId, path)
  }

  readonly saveActiveSkillFile: FileWorkbenchFileSaver = (path: string, content: string) => {
    const { workspaceId, skillId } = this.fileContext()
    return this.skillPackageAPI.saveFile(workspaceId, skillId, path, content)
  }

  readonly uploadActiveSkillFile: FileWorkbenchFileUploader = (file: File, path: string) => {
    const { workspaceId, skillId } = this.fileContext()
    return this.skillPackageAPI.uploadFile(workspaceId, skillId, file, path)
  }

  readonly deleteActiveSkillFile: FileWorkbenchFileDeleter = (path: string) => {
    const { workspaceId, skillId } = this.fileContext()
    return this.skillPackageAPI.deleteFile(workspaceId, skillId, path)
  }

  readonly downloadActiveSkillFile: FileWorkbenchFileDownloader = async (path, item) => {
    const { workspaceId, skillId } = this.fileContext()
    const blob = await firstValueFrom(this.skillPackageAPI.downloadFile(workspaceId, skillId, path))
    return {
      kind: 'blob',
      blob,
      fileName: item?.hasChildren ? `${path.split('/').pop() || path}.zip` : path.split('/').pop() || path
    } satisfies FileWorkbenchDownloadPayload
  }

  readonly #syncActiveSkillWithData = effect(() => {
    if (this.showFiles()) {
      if (this.#editorWorkspaceId() !== this.workspaceId() || this.loading() || this.listError()) return
      if (!this.activeSkill() && !this.fileWorkbench()?.dirty()) this.#editorWorkspaceId.set(null)
      return
    }
    const rows = this.filteredSkills()
    if (!rows.some((skill) => skill.id === this.activeSkillId())) this.activeSkillId.set(rows[0]?.id ?? null)
  })

  retrySkills() {
    this.#skillsResource.reload()
  }

  resetFilters() {
    this.filter.set(null)
    this.search.set('')
  }

  private focusSkill(id: string) {
    this.resetFilters()
    this.view.set('list')
    this.batch.set(false)
    this.activeSkillId.set(id)
    this.showDetail.set(true)
  }

  openFormatDialog() {
    this.#dialog.open(this.formatDialog(), {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 2rem)'
    })
  }

  install(method: InstallMethod) {
    if (method === 'github') this.openGithubInstallDialog()
    else if (method === 'local') this.openUploadDialog()
    else this.registerFromRepository()
  }

  getSkillIcon(skill: ISkillPackage): IconDefinition | null {
    const icon =
      normalizeSkillIcon(skill?.metadata?.icon) ??
      normalizeSkillIcon(skill?.metadata?.commands?.find((command) => normalizeSkillIcon(command.icon))?.icon)

    if (!icon || icon.color || icon.type === 'image') {
      return icon
    }

    return {
      ...icon,
      color: this.skillAccentColor(skill)
    }
  }

  skillAccentColor(skill: ISkillPackage | null | undefined): string {
    return readSkillMetadataColor(skill?.metadata) || skillTone(skill?.name || skill?.id || '')
  }

  skillIconBackground(active: boolean): string {
    return active
      ? 'color-mix(in oklab, var(--skill-color) 22%, var(--card))'
      : 'color-mix(in oklab, var(--skill-color) 14%, var(--card))'
  }

  displayName(skill: ISkillPackage | null | undefined): string {
    return (
      resolveI18nText(skill?.metadata?.displayName, this.#language()) || skill?.name || skill?.metadata?.name || '-'
    )
  }

  skillSummary(skill: ISkillPackage | null | undefined): string {
    const summary = [
      resolveI18nText(skill?.metadata?.summary, this.#language()),
      resolveI18nText(skill?.metadata?.description, this.#language()),
      skill?.skillIndex?.description
    ].find((value) => value?.trim() && !/^[|>][+-]?$/.test(value.trim()))
    return summary || skill?.metadata?.tags?.join(' · ') || this.repositoryLabel(skill)
  }

  repositoryLabel(skill: ISkillPackage | null | undefined): string {
    return (
      skill?.skillIndex?.repository?.name ||
      readGithubProvenanceText(skill?.metadata, 'repositoryUrl') ||
      this.#translate.instant('XP.Skill.DirectUpload')
    )
  }

  providerLabel(skill: ISkillPackage | null | undefined): string {
    if (skill?.skillIndex?.repository?.provider) {
      return skill.skillIndex.repository.provider
    }

    return (
      readGithubProvenanceText(skill?.metadata, 'sourceProvider') || this.#translate.instant('XP.Skill.LocalProvider')
    )
  }

  publisherLabel(skill: ISkillPackage | null | undefined): string {
    return (
      skill?.skillIndex?.publisher?.displayName ||
      skill?.skillIndex?.publisher?.name ||
      skill?.skillIndex?.publisher?.handle ||
      skill?.metadata?.author?.name ||
      this.#translate.instant('XP.Skill.LocalAuthor')
    )
  }

  formatStat(value?: number | null): string {
    return typeof value === 'number' && Number.isFinite(value) ? this.#compactNumber().format(value) : '--'
  }

  isDownloadingSkill(skillId: string | null | undefined) {
    return !!skillId && this.downloadingSkillIds().has(skillId)
  }

  async onInstalling(skill: ISkillRepositoryIndex) {
    const workspaceId = this.workspace()?.id
    const indexId = skill.id
    if (!this.canWrite() || !workspaceId || !indexId) {
      return
    }

    this.registering.set(true)
    try {
      const installed = await firstValueFrom(this.skillPackageAPI.installPackage(workspaceId, indexId))
      if (this.workspaceId() !== workspaceId) return
      this.resetFilters()
      this.#pendingAssistantSkillId.set(installed?.id ?? null)
      this.#toastr.success(this.#translate.instant('XP.Skill.SkillPackageInstalled'))
      this.#skillsResource.reload()
    } catch (error) {
      this.#toastr.danger(getErrorMessage(error))
    } finally {
      this.registering.set(false)
    }
  }

  openUploadDialog() {
    const workspaceId = this.workspace()?.id
    if (!this.canWrite() || !workspaceId) return

    this.#dialog
      .open<ISkillPackage[] | null>(XpertSkillUploadDialogComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 2rem)',
        data: { workspaceId }
      })
      .closed.subscribe((result) => {
        if (result?.length && workspaceId === this.workspace()?.id) {
          this.resetFilters()
          this.#skillsResource.reload()
          this.#pendingAssistantSkillId.set(result[0]?.id ?? null)
        }
      })
  }

  openGithubInstallDialog() {
    const dialogTemplate = this.githubInstallDialog()
    if (!this.canWrite() || !dialogTemplate || !this.workspace()?.id) {
      return
    }

    this.#githubInstallDialogRef = this.#dialog.open(dialogTemplate, {
      maxWidth: 'calc(100vw - 32px)',
      disableClose: true,
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog'
    })
  }

  closeGithubInstallDialog() {
    this.#githubInstallDialogRef?.close()
    this.#githubInstallDialogRef = null
  }

  onGithubSkillsInstalled(packages: ISkillPackage[]) {
    this.resetFilters()
    this.#skillsResource.reload()
    const firstPackageId = packages.find((item) => !!item.id)?.id
    if (firstPackageId) {
      this.#pendingAssistantSkillId.set(firstPackageId)
    }
    this.closeGithubInstallDialog()
  }

  registerFromRepository() {
    const dialogTemplate = this.registerRepositoryDialog()
    if (!this.canWrite() || !dialogTemplate || !this.workspace()?.id) {
      return
    }

    this.#registerDialogRef = this.#dialog.open(dialogTemplate, {
      maxWidth: 'calc(100vw - 32px)',
      disableClose: true,
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog'
    })

    this.#registerDialogRef.closed?.subscribe({
      next: () => {
        this.selectedRepository.set(null)
      }
    })
  }

  closeRegisterDialog() {
    this.#registerDialogRef?.close()
  }

  async activateSkill(skill: ISkillPackage) {
    const id = skill.id
    if (!id) return
    if (this.managing()) {
      this.setSkillSelection(id, !this.selectedSkillIds().has(id))
      return
    }
    const select = () => {
      this.activeSkillId.set(id)
      this.view.set('list')
      this.showDetail.set(true)
    }
    const workbench = this.fileWorkbench()
    if (workbench) await workbench.guardDirtyBefore(select)
    else select()
  }

  openFiles(skill: ISkillPackage) {
    const workspaceId = this.workspaceId()
    if (!workspaceId || !skill.id || this.managing()) return
    this.activeSkillId.set(skill.id)
    this.workbenchPane.set('tree')
    this.#editorWorkspaceId.set(workspaceId)
  }

  async confirmLeave(): Promise<boolean> {
    return this.fileWorkbench()?.guardDirtyBefore() ?? true
  }

  async backToSkills() {
    const back = () => this.#editorWorkspaceId.set(null)
    const workbench = this.fileWorkbench()
    if (workbench) await workbench.guardDirtyBefore(back)
    else back()
  }

  async downloadSkillPackage(skill: ISkillPackage, event?: MouseEvent) {
    event?.stopPropagation()
    const workspaceId = this.workspace()?.id
    const skillId = skill.id
    if (!workspaceId || !skillId || this.isDownloadingSkill(skillId)) {
      return
    }

    this.markDownloadingSkill(skillId, true)
    try {
      const blob = await firstValueFrom(this.skillPackageAPI.downloadPackage(workspaceId, skillId))
      triggerSkillPackageDownload(blob, `${toDownloadFileName(this.displayName(skill) || skill.name || skillId)}.zip`)
    } catch (error) {
      this.#toastr.danger(getErrorMessage(error))
    } finally {
      this.markDownloadingSkill(skillId, false)
    }
  }

  deleteSkill(skill: ISkillPackage) {
    if (!this.canWrite()) return
    const skillId = skill.id
    const workspaceId = this.workspace()?.id
    if (!skillId) {
      return
    }
    if (!workspaceId) {
      return
    }

    this.confirmDelete(
      {
        title: this.#translate.instant('XP.Skill.DeleteSkillPackageTitle'),
        value: skill.name,
        information: this.#translate.instant('XP.Skill.DeleteSkillPackageInfo')
      },
      () => {
        if (!this.canWrite() || workspaceId !== this.workspaceId()) return EMPTY
        this.#loading.set(true)
        return this.skillPackageAPI.uninstallPackageInWorkspace(workspaceId, skillId)
      }
    ).subscribe({
      next: () => {
        this.#loading.set(false)
        this.#toastr.success(this.#translate.instant('XP.Skill.SkillPackageDeleted'))
        this.#skillsResource.reload()
      },
      error: (error) => {
        this.#loading.set(false)
        this.#toastr.danger(getErrorMessage(error))
      }
    })
  }

  setAllSkillSelection(checked: boolean) {
    this.selectedSkillIds.set(
      checked
        ? new Set(
            this.filteredSkills()
              .map((skill) => skill.id)
              .filter((id): id is string => !!id)
          )
        : new Set()
    )
  }

  setSkillSelection(skillId: string | null | undefined, checked: boolean) {
    if (!skillId) {
      return
    }

    this.selectedSkillIds.update((selected) => {
      const next = new Set(selected)
      if (checked) {
        next.add(skillId)
      } else {
        next.delete(skillId)
      }
      return next
    })
  }

  deleteSelectedSkills() {
    const workspaceId = this.workspace()?.id
    if (!workspaceId) {
      return
    }

    if (!this.managing()) return
    const ids = this.selectedSkills().flatMap((skill) => (skill.id ? [skill.id] : []))
    if (!ids.length) {
      return
    }

    const failures: { id: string; error: unknown }[] = []
    this.confirmDelete(
      {
        title: this.#translate.instant('XP.Skill.DeleteSkillPackageTitle'),
        value: this.#translate.instant('XP.Skill.SelectedSkillPackages', {
          count: ids.length
        }),
        information: this.#translate.instant('XP.Skill.DeleteSkillPackageInfo')
      },
      () => {
        if (!this.canWrite() || workspaceId !== this.workspaceId()) return EMPTY
        this.#loading.set(true)
        return forkJoin(
          ids.map((id) =>
            this.skillPackageAPI.uninstallPackageInWorkspace(workspaceId, id).pipe(
              take(1),
              throwIfEmpty(),
              catchError((error: unknown) => {
                failures.push({ id, error })
                return of(null)
              })
            )
          )
        )
      }
    ).subscribe({
      next: () => {
        this.#loading.set(false)
        if (workspaceId !== this.workspaceId()) return
        this.#skillsResource.reload()
        if (failures.length) {
          this.selectedSkillIds.update(
            (selected) => new Set(failures.map(({ id }) => id).filter((id) => selected.has(id)))
          )
          this.#toastr.danger(getErrorMessage(failures[0].error))
          return
        }
        this.batch.set(false)
        this.#toastr.success(this.#translate.instant('XP.Skill.SkillPackagesDeleted'))
      },
      error: (error) => {
        this.#loading.set(false)
        this.#toastr.danger(getErrorMessage(error))
      }
    })
  }

  private markDownloadingSkill(skillId: string, downloading: boolean) {
    this.downloadingSkillIds.update((ids) => {
      const next = new Set(ids)
      if (downloading) {
        next.add(skillId)
      } else {
        next.delete(skillId)
      }
      return next
    })
  }
}

function triggerSkillPackageDownload(blob: Blob, fileName: string) {
  const anchor = document.createElement('a')
  const objectUrl = URL.createObjectURL(blob)
  anchor.href = objectUrl
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(objectUrl)
}

function toDownloadFileName(value: string) {
  return value.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'skill'
}

function readGithubProvenanceText(metadata: ISkillPackage['metadata'] | null | undefined, key: string): string {
  const provenance = metadata?.provenance
  if (!isObjectValue(provenance)) {
    return ''
  }

  const sourceProvider = readStringProperty(provenance, 'sourceProvider')
  if (sourceProvider !== 'github') {
    return ''
  }

  return readStringProperty(provenance, key)
}

function readSkillMetadataColor(metadata: ISkillPackage['metadata'] | null | undefined): string {
  const color = metadata?.color?.trim()
  if (color) {
    return color
  }

  if (metadata && typeof Reflect.get(metadata, 'brandColor') === 'string') {
    return Reflect.get(metadata, 'brandColor').trim()
  }

  return ''
}

function normalizeSkillIcon(value: unknown): IconDefinition | null {
  if (!isObjectValue(value)) {
    return null
  }

  const type = readStringProperty(value, 'type') as IconDefinition['type']
  const iconValue = readStringProperty(value, 'value')
  if (!type || !iconValue) {
    return null
  }

  return {
    ...(value as IconDefinition),
    type,
    value: iconValue
  }
}

function readStringProperty(value: object, key: string): string {
  const property = Reflect.get(value, key)
  return typeof property === 'string' ? property.trim() : ''
}

function isObjectValue(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
