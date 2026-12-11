import { Dialog } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import { afterNextRender, Component, effect, inject, input, model, output, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { RouterModule } from '@angular/router'
import {
  getErrorMessage,
  ISkillRepository,
  ISkillRepositoryIndex,
  WORKSPACE_PUBLIC_SKILL_SOURCE_PROVIDER
} from '@cloud/app/@core'
import { ZardIconComponent, injectConfirmDelete, ZardButtonComponent } from '@xpert-ai/headless-ui'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { finalize } from 'rxjs'
import { SkillRepositoryService, ToastrService } from '../../../@core/services'
import { XpertSkillRepositoryRegisterComponent } from '../register/register.component'
import { XpertSkillRepositoryComponent } from '../skill-repository/skill-repository.component'

@Component({
  standalone: true,
  selector: 'xp-skill-repositories',
  templateUrl: './skill-repositories.component.html',
  styleUrls: ['./skill-repositories.component.scss'],
  imports: [
    ZardIconComponent,
    ZardButtonComponent,
    CommonModule,
    RouterModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule
  ]
})
export class XpertSkillRepositoriesComponent {
  readonly repositoryService = inject(SkillRepositoryService)
  readonly toastr = inject(ToastrService)
  readonly confirmDelete = injectConfirmDelete()
  readonly #translate = inject(TranslateService)
  readonly #dialog = inject(Dialog)

  // Inputs
  readonly readonlyMode = input<boolean>(false, { alias: 'readonly' })
  readonly selectedRepositoryId = model<string | null>(null)
  readonly selectedRepository = model<ISkillRepository | null>(null)
  readonly repositoriesLoaded = output<ISkillRepository[]>()

  readonly repositories = signal<ISkillRepository[]>([])

  readonly loadingRepos = signal(false)
  readonly savingRepo = signal(false)

  readonly loading = signal(false)

  constructor() {
    effect(
      () => {
        if (this.selectedRepositoryId()) {
          this.selectedRepository.set(this.repositories().find((repo) => repo.id === this.selectedRepositoryId()))
        }
      },
      { allowSignalWrites: true }
    )
    afterNextRender(() => {
      this.loadRepositories()
    })
  }

  loadRepositories() {
    this.loadingRepos.set(true)
    const repositories$ = this.readonlyMode()
      ? this.repositoryService.getAvailables()
      : this.repositoryService.getAllInOrg()

    repositories$.pipe(finalize(() => this.loadingRepos.set(false))).subscribe({
      next: ({ items }) => {
        const repositories = items ?? []
        this.repositories.set(repositories)
        this.repositoriesLoaded.emit(repositories)
        // if (!this.selectedRepositoryId() && items?.length) {
        //   this.selectedRepositoryId.set(items[0].id)
        // }
      },
      error: (err) => {
        this.repositoriesLoaded.emit(this.repositories())
        this.toastr.error(getErrorMessage(err))
      }
    })
  }

  selectRepository(repo: ISkillRepository) {
    this.selectedRepositoryId.set(repo.id)
  }

  displayName(item: ISkillRepositoryIndex) {
    return item.name || item.skillId || item.skillPath
  }

  isSystemManaged(repo: ISkillRepository) {
    return repo.provider === WORKSPACE_PUBLIC_SKILL_SOURCE_PROVIDER
  }

  openRepository(repo: ISkillRepository, event: Event) {
    event.stopPropagation()
    this.#dialog
      .open(XpertSkillRepositoryComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          repository: repo
        },
        disableClose: true
      })
      .closed.subscribe({
        next: (result) => {
          //
        }
      })
  }

  editRepository(repo: ISkillRepository, event: Event) {
    if (this.isSystemManaged(repo)) {
      return
    }
    event.stopPropagation()
    this.#dialog
      .open<string | null>(XpertSkillRepositoryRegisterComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          repository: repo
        }
      })
      .closed.subscribe({
        next: (repositoryId) => {
          if (repositoryId) {
            this.selectedRepositoryId.set(repositoryId)
            this.loadRepositories()
          }
        }
      })
  }

  deleteRepository(repo: ISkillRepository, event: Event) {
    if (this.isSystemManaged(repo)) {
      return
    }
    event.stopPropagation()
    this.confirmDelete(
      {
        value: repo.name,
        information: this.#translate.instant('Pro.DeleteSkillRepositoryConfirm', {
          Default: 'Are you sure you want to delete this skill repository?'
        })
      },
      () => {
        this.savingRepo.set(true)
        return this.repositoryService.delete(repo.id).pipe(finalize(() => this.savingRepo.set(false)))
      }
    ).subscribe({
      next: () => {
        if (this.selectedRepositoryId() === repo.id) {
          this.selectedRepositoryId.set(null)
          this.selectedRepository.set(null)
        }
        this.toastr.success(
          this.#translate.instant('Pro.RepositoryDeleted', {
            Default: 'Repository deleted'
          })
        )
        this.loadRepositories()
      },
      error: (err) => {
        this.toastr.error(getErrorMessage(err))
      }
    })
  }
}
