import { WorkspaceHeadingComponent } from '../workspace-heading.component'
import {
  CdkConfirmDeleteComponent,
  DisplayBehaviour,
  XpCommonModule,
  XpI18nPipe,
  ZardButtonComponent,
  ZardEmptyComponent,
  ZardIconComponent,
  ZardSegmentedComponent,
  injectConfirm,
  injectConfirmUnique,
  myRxResource,
  uploadYamlFile
} from '@xpert-ai/headless-ui'
import { workspaceText, sections } from '../workspace-labels'
import { onWorkspaceLaunch } from '../workspace-launch'
import { Dialog } from '@angular/cdk/dialog'

import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { XpertBasicDialogComponent, XpertCardComponent } from 'apps/cloud/src/app/@shared/xpert'
import { isNil, omitBy } from 'lodash-es'
import { NGXLogger } from 'ngx-logger'
import { EMPTY, firstValueFrom } from 'rxjs'
import { map, skip, switchMap } from 'rxjs/operators'
import {
  getErrorMessage,
  IKnowledgebase,
  IXpert,
  OrderTypeEnum,
  routeAnimations,
  ToastrService,
  TXpertTeamDraft,
  XpertAPIService,
  XpertTypeEnum,
  XpertWorkspaceService
} from '../../../../@core'
import { AppService } from '../../../../app.service'
import { blankAssistantDialogConfig } from '../../xpert/blank/blank-wizard.util'
import { BlankXpertWizardResult, XpertNewBlankComponent } from '../../xpert/index'
import { XpertWorkspaceHomeComponent } from '../home/home.component'

@Component({
  standalone: true,
  imports: [
    WorkspaceHeadingComponent,
    XpI18nPipe,
    ZardEmptyComponent,
    ZardIconComponent,
    FormsModule,
    ReactiveFormsModule,
    RouterModule,
    TranslateModule,
    XpCommonModule,
    XpertCardComponent,
    ZardButtonComponent,
    ZardSegmentedComponent
  ],
  selector: 'xpert-workspace-xperts',
  templateUrl: './xperts.component.html',
  styleUrl: '../resource-grid.css',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceXpertsComponent {
  readonly copy = workspaceText
  readonly sections = sections
  DisplayBehaviour = DisplayBehaviour
  eXpertTypeEnum = XpertTypeEnum

  readonly appService = inject(AppService)
  readonly router = inject(Router)
  readonly route = inject(ActivatedRoute)
  readonly logger = inject(NGXLogger)
  readonly dialog = inject(Dialog)
  readonly #toastr = inject(ToastrService)
  readonly #translate = inject(TranslateService)
  readonly workspaceService = inject(XpertWorkspaceService)
  readonly xpertService = inject(XpertAPIService)
  readonly homeComponent = inject(XpertWorkspaceHomeComponent)
  readonly i18n = new XpI18nPipe()
  readonly confirmUnique = injectConfirmUnique()
  readonly #confirm = injectConfirm()
  readonly #destroyRef = inject(DestroyRef)
  readonly showArchived = signal(false)
  readonly restoringId = signal<string | null>(null)

  readonly isMobile = this.appService.isMobile
  readonly lang = this.appService.lang

  readonly workspace = this.homeComponent.workspace
  readonly canWriteWorkspace = this.homeComponent.canWriteWorkspace
  readonly tags = this.homeComponent.tags
  readonly builtinTags = this.homeComponent.toolTags
  readonly searchText = this.homeComponent.searchText

  readonly #xperts = myRxResource({
    request: () => {
      const where = {
        type: XpertTypeEnum.Agent,
        latest: true
      }
      if (!this.workspace()) return null
      const workspaceId = this.workspace().id
      return { workspaceId, where }
    },
    loader: ({ request }) => {
      return request
        ? this.xpertService
            .getAllByWorkspace(request.workspaceId, {
              where: omitBy(request.where, isNil),
              order: { updatedAt: OrderTypeEnum.DESC },
              relations: ['createdBy', 'tags', 'knowledgebase']
            })
            .pipe(map(({ items }) => items.filter((item) => item.latest)))
        : null
    }
  })

  readonly filteredXperts = computed(() => {
    const searchText = this.searchText()?.toLowerCase()
    const tags = this.tags()
    return this.#xperts
      .value()
      ?.filter((item) => (tags?.length ? tags.some((t) => item.tags.some((tt) => tt.name === t.name)) : true))
      .filter((item) =>
        searchText
          ? item.title?.toLowerCase().includes(searchText) ||
            item.name.toLowerCase().includes(searchText) ||
            item.description?.toLowerCase().includes(searchText)
          : true
      )
  })

  readonly archivedCount = computed(() => this.filteredXperts()?.filter((item) => item.active === false).length ?? 0)
  readonly xperts = computed(() =>
    this.filteredXperts()?.filter((item) => (item.active === false) === this.showArchived())
  )

  readonly loadError = this.#xperts.error

  readonly #loading = signal(false)

  readonly loading = computed(() => this.#loading() || this.#xperts.status() === 'loading')

  constructor() {
    onWorkspaceLaunch(this.homeComponent, 'xperts', {
      create: () => this.newBlank(),
      importFile: () => this.importDSL()
    })
    this.xpertService
      .onRefresh()
      // The resource already loads initially; ignore the BehaviorSubject's replay.
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.refresh())
  }

  refresh() {
    this.#xperts.reload()
  }

  async restoreXpert(xpert: IXpert) {
    if (
      !this.canWriteWorkspace() ||
      this.restoringId() ||
      xpert.active !== false ||
      xpert.workspaceId !== this.workspace()?.id
    )
      return
    const workspaceId = this.workspace()?.id
    this.restoringId.set(xpert.id)
    try {
      const confirmed = await firstValueFrom(
        this.#confirm<boolean>({
          title: this.#translate.instant('XP.Xpert.ArchiveManagement.Restore'),
          information: this.#translate.instant('XP.Xpert.ArchiveManagement.ConfirmRestore', {
            name: xpert.title || xpert.name
          })
        }),
        { defaultValue: false }
      )
      if (!confirmed || this.#destroyRef.destroyed || this.workspace()?.id !== workspaceId || !this.canWriteWorkspace())
        return
      await firstValueFrom(this.xpertService.restoreArchived(xpert.id))
      if (this.#destroyRef.destroyed || this.workspace()?.id !== workspaceId) return
      this.#toastr.success(
        'XP.Xpert.ArchiveManagement.Restored',
        { Default: 'Assistant restored' },
        xpert.title || xpert.name
      )
    } catch (error) {
      if (!this.#destroyRef.destroyed && this.workspace()?.id === workspaceId)
        this.#toastr.error(getErrorMessage(error))
    } finally {
      this.restoringId.set(null)
    }
  }

  newBlank() {
    if (!this.canWriteWorkspace()) {
      return
    }

    this.dialog
      .open<BlankXpertWizardResult>(XpertNewBlankComponent, blankAssistantDialogConfig(this.workspace()))
      .closed.subscribe((result) => {
        if (result?.xpert?.id) {
          this.openXpert(result.xpert)
        }
      })
  }

  openWithKeyboard(event: Event) {
    if (event.target === event.currentTarget && event.currentTarget instanceof HTMLElement) {
      event.currentTarget.click()
    }
  }

  deleteXpert(xpert: IXpert) {
    if (!this.canWriteWorkspace()) {
      return
    }

    this.dialog
      .open(CdkConfirmDeleteComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 2rem)',
        data: {
          value: xpert.title,
          information: this.#translate.instant('XP.Xpert.DeleteAllDataXpert', {
            value: xpert.name,
            Default: `Delete all data of xpert '${xpert.name}'?`
          })
        }
      })
      .closed.pipe(
        switchMap((confirm) => {
          if (confirm) {
            this.#loading.set(true)
            return this.xpertService.delete(xpert.id)
          }
          return EMPTY
        })
      )
      .subscribe({
        next: () => {
          this.#loading.set(false)
          this.#toastr.success('XP.Messages.DeletedSuccessfully', { Default: 'Deleted successfully!' }, xpert.title)
          this.refresh()
        },
        error: (error) => {
          this.#loading.set(false)
          this.#toastr.error(getErrorMessage(error))
        }
      })
  }

  importDSL() {
    if (!this.canWriteWorkspace()) {
      return
    }

    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.yaml, .yml'

    input.onchange = (event: Event) => {
      const target = event.target instanceof HTMLInputElement ? event.target : null
      const file = target?.files?.[0]
      if (file) {
        uploadYamlFile<TXpertTeamDraft>(file)
          .then((parsedDSL) => {
            // Assuming there's a method to handle the parsed DSL
            this.handleImportedDSL(parsedDSL)
          })
          .catch((error) => {
            this.#toastr.error(
              this.#translate.instant('XP.Xpert.ImportError', { Default: 'Failed to import DSL file' }) +
                ': ' +
                getErrorMessage(error)
            )
          })
      }
    }

    input.click()
  }

  handleImportedDSL(dsl: TXpertTeamDraft) {
    this.dialog
      .open<Partial<IXpert>>(XpertBasicDialogComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          name: dsl.team.name,
          avatar: dsl.team.avatar,
          description: dsl.team.description,
          title: dsl.team.title,
          copilotModel: dsl.team.copilotModel,
          workspaceDataScope: 'shared'
        }
      })
      .closed.pipe(
        switchMap((basic) => {
          if (basic) {
            this.#loading.set(true)
            const { workspaceDataScope, ...portableBasic } = basic
            return this.xpertService.importDSL(
              {
                ...dsl,
                team: {
                  ...dsl.team,
                  ...portableBasic,
                  workspaceId: this.workspace().id
                }
              },
              { workspaceDataScope: workspaceDataScope ?? 'shared' }
            )
          }
          return EMPTY
        })
      )
      .subscribe({
        next: (xpert) => {
          this.#loading.set(false)
          this.router.navigate(['/xpert/x/', xpert.id])
          this.#toastr.success(
            this.#translate.instant('XP.Xpert.ImportSuccess', { Default: 'DSL file imported successfully' })
          )
        },
        error: (err) => {
          this.#loading.set(false)
          this.#toastr.error(
            this.#translate.instant('XP.Xpert.ImportError', { Default: 'Failed to import DSL file' }) +
              ': ' +
              getErrorMessage(err)
          )
        }
      })
  }

  onKnowledgeDeleted(event: IKnowledgebase) {
    if (event.pipelineId) {
      this.refresh()
    }
  }

  private openXpert(xpert: IXpert) {
    if (xpert.type === XpertTypeEnum.Knowledge && xpert.knowledgebase?.id) {
      this.router.navigate(['/xpert/knowledges', xpert.knowledgebase.id, 'xpert', xpert.id])
      return
    }

    if (xpert.type === XpertTypeEnum.Copilot) {
      this.router.navigate(['/xpert/x/', xpert.id, 'copilot'])
      return
    }

    this.router.navigate(['/xpert/x/', xpert.id, 'agents'])
  }
}
