import {
  ZardIconComponent,
  XpDialogFrameImports,
  ZardButtonComponent,
  XpDialogActionGroupDirective,
  ZardSegmentedComponent,
  ZardSegmentedItemComponent
} from '@xpert-ai/headless-ui'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import { Dialog } from '@angular/cdk/dialog'
import { afterNextRender, Component, inject, model, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { RouterModule } from '@angular/router'
import {
  getErrorMessage,
  ISkillRepository,
  ISkillRepositoryIndex,
  WORKSPACE_PUBLIC_SKILL_SOURCE_PROVIDER
} from '@cloud/app/@core'
import { TranslateModule } from '@ngx-translate/core'

import { SkillRepositoryIndexService, SkillRepositoryService, ToastrService } from '../../../@core/services'
import { XpertSkillIndexesComponent } from '../indexes/indexes.component'
import { XpertSkillUploadDialogComponent } from '../../../features/xpert/workspace/skills/skill-upload-dialog.component'

@Component({
  standalone: true,
  selector: 'xp-skill-repository',
  templateUrl: './skill-repository.component.html',
  imports: [
    ZardIconComponent,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    XpDialogActionGroupDirective,
    CommonModule,
    RouterModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    ZardSegmentedComponent,
    ZardSegmentedItemComponent,
    XpertSkillIndexesComponent
  ]
})
export class XpertSkillRepositoryComponent {
  readonly repositoryService = inject(SkillRepositoryService)
  readonly indexService = inject(SkillRepositoryIndexService)
  readonly toastr = inject(ToastrService)
  readonly #dialogRef = inject(DialogRef)
  readonly #dialog = inject(Dialog)
  readonly #data = inject<{ repository: ISkillRepository }>(DIALOG_DATA)

  readonly repository = model<ISkillRepository>(this.#data?.repository)
  readonly indexes = signal<ISkillRepositoryIndex[]>([])
  readonly mode = model<'incremental' | 'full'>('incremental')

  readonly loading = signal(false)
  readonly loadingIndexes = signal(false)

  constructor() {
    afterNextRender(() => {
      const repositoryId = this.repository()?.id
      if (repositoryId) {
        this.loadIndexes(repositoryId)
      }
    })
  }

  close() {
    this.#dialogRef.close()
  }

  get canUploadPackages() {
    return this.repository()?.provider === WORKSPACE_PUBLIC_SKILL_SOURCE_PROVIDER
  }

  openUploadDialog() {
    const repositoryId = this.repository()?.id
    if (!repositoryId) {
      return
    }

    this.#dialog
      .open<Array<ISkillRepositoryIndex> | null>(XpertSkillUploadDialogComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 2rem)',
        data: {
          repositoryId
        }
      })
      .closed.subscribe((result) => {
        if (result?.length) {
          this.loadIndexes(repositoryId)
        }
      })
  }

  reloadIndexes() {
    this.loading.set(true)
    const repositoryId = this.repository()?.id
    this.indexService.sync(repositoryId, this.mode()).subscribe({
      next: () => {
        this.loading.set(false)
        this.toastr.success('Repository indexes reloaded')
        this.loadIndexes(repositoryId)
      },
      error: (err) => {
        this.loading.set(false)
        this.toastr.error(getErrorMessage(err))
      }
    })
  }

  loadIndexes(repositoryId: string) {
    this.loadingIndexes.set(true)
    this.indexService.getAllByRepository(repositoryId).subscribe({
      next: ({ items }) => {
        this.loadingIndexes.set(false)
        this.indexes.set(items ?? [])
      },
      error: (err) => {
        this.loadingIndexes.set(false)
        this.toastr.error(getErrorMessage(err))
      }
    })
  }
}
