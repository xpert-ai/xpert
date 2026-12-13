import { NgTemplateOutlet } from '@angular/common'
import { WorkspaceHeadingComponent } from '../workspace-heading.component'
import {
  XpI18nPipe,
  ZardButtonComponent,
  ZardCardComponent,
  ZardEmptyComponent,
  ZardIconComponent,
  ZardMenuImports,
  injectConfirmDelete,
  injectConfirmUnique,
  nonBlank
} from '@xpert-ai/headless-ui'
import { workspaceText, sections } from '../workspace-labels'
import { onWorkspaceLaunch } from '../workspace-launch'
import { Component, computed, inject, output } from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { Dialog } from '@angular/cdk/dialog'
import { BehaviorSubject, filter, firstValueFrom, map, switchMap } from 'rxjs'
import {
  getErrorMessage,
  IKnowledgebase,
  injectHelpWebsite,
  injectTranslate,
  KnowledgebasePermission,
  KnowledgebaseService,
  KnowledgebaseTypeEnum,
  OrderTypeEnum,
  routeAnimations,
  Store,
  ToastrService
} from '../../../../@core'
import { EmojiAvatarComponent } from '../../../../@shared/avatar'
import { UserProfileInlineComponent } from '../../../../@shared/user'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { XpertNewKnowledgeComponent } from '../../knowledge'
import { getKnowledgebaseDefaultRoute } from '../../knowledge/knowledgebase/knowledgebase-route'

@Component({
  standalone: true,
  selector: 'xp-xpert-workspace-knowledges',
  templateUrl: './knowledges.component.html',
  styleUrl: '../resource-grid.css',
  imports: [
    NgTemplateOutlet,
    WorkspaceHeadingComponent,
    XpI18nPipe,
    ZardCardComponent,
    ...ZardMenuImports,
    ZardEmptyComponent,
    ZardButtonComponent,
    ZardIconComponent,
    RouterModule,
    TranslateModule,
    EmojiAvatarComponent,
    UserProfileInlineComponent
  ],
  animations: [routeAnimations]
})
export class XpertWorkspaceKnowledgesComponent {
  readonly copy = workspaceText
  readonly sections = sections
  KnowledgebasePermission = KnowledgebasePermission

  readonly knowledgebaseService = inject(KnowledgebaseService)
  readonly _toastrService = inject(ToastrService)
  readonly #store = inject(Store)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #translate = injectTranslate('XP.Knowledgebase')
  readonly helpWebsite = injectHelpWebsite()
  readonly confirmUnique = injectConfirmUnique()
  readonly confirmDelete = injectConfirmDelete()
  readonly homeComponent = inject(XpertWorkspaceHomeComponent)
  readonly #dialog = inject(Dialog)

  // Outputs
  readonly deleted = output<IKnowledgebase>()

  // States
  readonly organizationId$ = this.#store.selectOrganizationId()

  readonly workspace = this.homeComponent.workspace

  constructor() {
    onWorkspaceLaunch(this.homeComponent, 'knowledges', { create: () => this.newKnowledgebase() })
  }
  readonly canWriteWorkspace = this.homeComponent.canWriteWorkspace
  readonly workspaceId = computed(() => this.workspace()?.id)
  readonly searchText = this.homeComponent.searchText
  readonly refresh$ = new BehaviorSubject<boolean>(true)

  readonly #knowledgebases = toSignal(
    toObservable(this.workspaceId).pipe(
      filter(nonBlank),
      switchMap((workspaceId) =>
        this.refresh$.pipe(
          switchMap(() =>
            this.knowledgebaseService.getAllByWorkspace(workspaceId, {
              relations: ['createdBy'],
              order: { updatedAt: OrderTypeEnum.DESC }
            })
          )
        )
      ),
      map(({ items }) => items)
    )
  )
  readonly knowledgebases = computed(() => {
    const items = this.#knowledgebases()
    const searchText = this.searchText()?.trim().toLowerCase()
    return searchText
      ? items?.filter(
          (item) => item.name.toLowerCase().includes(searchText) || item.description?.toLowerCase().includes(searchText)
        )
      : items
  })

  refresh() {
    this.refresh$.next(true)
  }

  openKnowledgebase(id: string) {
    this.#router.navigate(['/xpert/knowledges', id], {
      queryParams: { returnTo: this.workspaceReturnTo() }
    })
  }

  newKnowledgebase() {
    if (!this.canWriteWorkspace()) {
      return
    }

    this.#dialog
      .open<IKnowledgebase>(XpertNewKnowledgeComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          workspaceId: this.workspaceId()
        }
      })
      .closed.subscribe({
        next: (knowledgebase) => {
          if (knowledgebase) {
            this.#router.navigate(
              getKnowledgebaseDefaultRoute({
                id: knowledgebase.id,
                type: knowledgebase.type ?? KnowledgebaseTypeEnum.Standard
              }),
              {
                queryParams: { returnTo: this.workspaceReturnTo() }
              }
            )
          }
        }
      })
  }

  async edit(item: IKnowledgebase) {
    if (!this.canManage(item)) {
      return
    }

    let knowledgebase: IKnowledgebase
    try {
      knowledgebase = await firstValueFrom(this.knowledgebaseService.getDetail(item.id))
    } catch (error) {
      this._toastrService.error(getErrorMessage(error), 'Error')
      return
    }
    if (!this.canManage(knowledgebase)) return

    this.#dialog
      .open<IKnowledgebase>(XpertNewKnowledgeComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          workspaceId: this.workspaceId(),
          knowledgebase
        }
      })
      .closed.subscribe({
        next: (updated) => {
          if (updated) {
            this.refresh()
          }
        }
      })
  }

  remove(item: IKnowledgebase) {
    if (!this.canManage(item)) {
      return
    }

    this.confirmDelete(
      {
        value: item.name,
        information:
          this.#translate()?.ConfirmDeleteKnowledgebase || `Confirm delete knowledgebase and all its contents?`
      },
      this.knowledgebaseService.delete(item.id)
    ).subscribe({
      next: () => {
        this.refresh()
        this.deleted.emit(item)
        this._toastrService.success('XP.Messages.DeletedSuccessfully', 'Deleted Successfully')
      },
      error: (error) => {
        this._toastrService.error(getErrorMessage(error), 'Error')
      }
    })
  }

  canManage(item: IKnowledgebase) {
    return this.canWriteWorkspace() && !!item.workspaceId && item.workspaceId === this.workspaceId()
  }

  private workspaceReturnTo() {
    return `/xpert/w/${this.workspaceId()}/knowledges`
  }
}
