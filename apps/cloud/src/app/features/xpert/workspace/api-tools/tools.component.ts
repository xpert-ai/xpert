import { NgTemplateOutlet } from '@angular/common'
import { WorkspaceHeadingComponent } from '../workspace-heading.component'
import {
  DisplayBehaviour,
  XpI18nPipe,
  ZardButtonComponent,
  ZardEmptyComponent,
  ZardIconComponent,
  injectConfirmUnique
} from '@xpert-ai/headless-ui'
import { workspaceText } from '../workspace-labels'
import { onWorkspaceLaunch } from '../workspace-launch'
import { Dialog } from '@angular/cdk/dialog'

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'

import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { ToolsetCardComponent } from 'apps/cloud/src/app/@shared/xpert'
import { isNil, omitBy } from 'lodash-es'
import { NGXLogger } from 'ngx-logger'
import { derivedAsync } from 'ngxtension/derived-async'
import { BehaviorSubject, EMPTY } from 'rxjs'
import { map, switchMap } from 'rxjs/operators'
import {
  injectHelpWebsite,
  IXpertToolset,
  OrderTypeEnum,
  routeAnimations,
  ToastrService,
  XpertToolsetCategoryEnum,
  XpertToolsetService,
  XpertTypeEnum
} from '../../../../@core'
import { AppService } from '../../../../app.service'
import { XpertStudioCreateToolComponent } from '../../tools/create/create.component'
import { XpertWorkspaceHomeComponent } from '../home/home.component'

@Component({
  standalone: true,
  imports: [
    NgTemplateOutlet,
    WorkspaceHeadingComponent,
    XpI18nPipe,
    ZardEmptyComponent,
    ZardButtonComponent,
    ZardIconComponent,
    TranslateModule,
    ToolsetCardComponent
  ],
  selector: 'xpert-workspace-api-tools',
  templateUrl: './tools.component.html',
  styleUrl: '../resource-grid.css',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceApiToolsComponent {
  readonly copy = workspaceText
  DisplayBehaviour = DisplayBehaviour
  eXpertTypeEnum = XpertTypeEnum

  readonly appService = inject(AppService)
  readonly router = inject(Router)
  readonly route = inject(ActivatedRoute)
  readonly logger = inject(NGXLogger)
  readonly dialog = inject(Dialog)
  readonly #toastr = inject(ToastrService)
  readonly #translate = inject(TranslateService)
  readonly toolsetService = inject(XpertToolsetService)
  readonly homeComponent = inject(XpertWorkspaceHomeComponent)
  readonly i18n = new XpI18nPipe()
  readonly confirmUnique = injectConfirmUnique()

  readonly isMobile = this.appService.isMobile
  readonly lang = this.appService.lang

  readonly helpWebsite = injectHelpWebsite()
  readonly workspace = this.homeComponent.workspace
  readonly type = this.homeComponent.type
  readonly tags = this.homeComponent.tags
  readonly builtinTags = this.homeComponent.toolTags
  readonly searchText = this.homeComponent.searchText

  readonly refresh$ = new BehaviorSubject<void>(null)

  readonly #toolsets = derivedAsync(() => {
    const where = {
      category: XpertToolsetCategoryEnum.API
    }
    const workspaceId = this.workspace()?.id
    if (!workspaceId) return EMPTY
    return this.refresh$.pipe(
      switchMap(() =>
        this.toolsetService.getAllByWorkspace(workspaceId, {
          where: omitBy(where, isNil),
          relations: ['createdBy', 'tags'],
          order: {
            updatedAt: OrderTypeEnum.DESC
          }
        })
      ),
      map(({ items }) => items)
    )
  })

  readonly toolsets = computed(() => {
    const searchText = this.searchText()?.toLowerCase()
    const tags = this.tags()
    return this.#toolsets()
      ?.filter((toolset) => (tags?.length ? tags.some((t) => toolset.tags.some((tt) => tt.name === t.name)) : true))
      .filter((toolset) =>
        searchText
          ? toolset.name.toLowerCase().includes(searchText) || toolset.description?.toLowerCase().includes(searchText)
          : true
      )
  })

  readonly apiToolsets = computed(() => this.toolsets()?.filter((_) => _.category === XpertToolsetCategoryEnum.API))

  constructor() {
    onWorkspaceLaunch(this.homeComponent, 'custom', { create: () => this.createTool() })
    //
  }

  refresh() {
    this.refresh$.next()
  }

  createTool() {
    this.dialog
      .open(XpertStudioCreateToolComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: {
          workspace: this.workspace(),
          type: 'openapi'
        }
      })
      .closed.subscribe({
        next: (toolset) => {
          if (toolset) {
            this.refresh()
          }
        }
      })
  }

  navigateTo(toolset: IXpertToolset) {
    if (toolset.category === XpertToolsetCategoryEnum.API) {
      this.router.navigate(['/xpert/tool', toolset.id])
    }
  }
}
