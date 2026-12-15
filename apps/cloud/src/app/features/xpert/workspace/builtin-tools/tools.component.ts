import {
  DisplayBehaviour,
  XpI18nPipe,
  ZardButtonComponent,
  ZardEmptyComponent,
  injectConfirmUnique
} from '@xpert-ai/headless-ui'
import { WorkspaceHeadingComponent } from '../workspace-heading.component'
import { workspaceText } from '../workspace-labels'
import { onWorkspaceLaunch } from '../workspace-launch'
import { Dialog } from '@angular/cdk/dialog'

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { ToolProviderCardComponent, ToolsetCardComponent } from 'apps/cloud/src/app/@shared/xpert'
import { isNil, omitBy } from 'lodash-es'
import { NGXLogger } from 'ngx-logger'
import { derivedAsync } from 'ngxtension/derived-async'
import { BehaviorSubject } from 'rxjs'
import { map, switchMap } from 'rxjs/operators'
import {
  IToolProvider,
  IXpertToolset,
  OrderTypeEnum,
  routeAnimations,
  ToastrService,
  XpertToolsetCategoryEnum,
  XpertToolsetService,
  XpertTypeEnum
} from '../../../../@core'
import { AppService } from '../../../../app.service'
import { XpertToolConfigureBuiltinComponent } from '../../tools'
import { XpertWorkspaceHomeComponent } from '../home/home.component'

@Component({
  standalone: true,
  imports: [
    ZardButtonComponent,
    WorkspaceHeadingComponent,
    XpI18nPipe,
    ZardEmptyComponent,
    TranslateModule,
    ToolsetCardComponent,
    ToolProviderCardComponent
  ],
  selector: 'xpert-workspace-builtin-tools',
  templateUrl: './tools.component.html',
  styleUrl: '../resource-grid.css',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceBuiltinToolsComponent {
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

  readonly workspace = this.homeComponent.workspace
  readonly type = this.homeComponent.type
  readonly tags = this.homeComponent.tags
  readonly builtinTags = this.homeComponent.toolTags
  readonly searchText = this.homeComponent.searchText

  readonly refresh$ = new BehaviorSubject<void>(null)

  readonly #toolsets = derivedAsync(() => {
    const where = {
      category: this.type()
      // type: 'openapi'
    }
    if (!this.workspace()) return null
    const workspaceId = this.workspace().id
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

  readonly #builtinToolProviders = derivedAsync(() => this.toolsetService.getProviders())
  readonly #implementedBuiltinProviderNames = computed(
    () =>
      new Set(
        this.#builtinToolProviders()
          ?.filter((provider) => !provider.not_implemented)
          .map((provider) => provider.name)
      )
  )

  readonly builtinToolProviders = computed(() => {
    const searchText = this.searchText()?.toLowerCase()
    return this.#builtinToolProviders()
      ?.filter((provider) => !provider.not_implemented)
      ?.filter((provider) => {
        if (this.tags()?.length) {
          return this.tags().some((tag) => provider.tags?.some((_) => _ === tag.name))
        }
        return true
      })
      .filter((provider) =>
        searchText
          ? provider.name.toLowerCase().includes(searchText) ||
            this.i18n.transform(provider.description)?.toLowerCase().includes(searchText)
          : true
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

  readonly builtinToolsets = computed(() => {
    const implementedProviderNames = this.#implementedBuiltinProviderNames()
    return this.toolsets()?.filter(
      (toolset) => toolset.category === XpertToolsetCategoryEnum.BUILTIN && implementedProviderNames.has(toolset.type)
    )
  })

  constructor() {
    onWorkspaceLaunch(this.homeComponent, 'builtin', {
      items: () => this.builtinToolsets(),
      open: (item) => this.navigateTo(item)
    })
    //
  }

  refresh() {
    this.refresh$.next()
  }

  configureToolBuiltin(provider: IToolProvider) {
    this.dialog
      .open(XpertToolConfigureBuiltinComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: {
          providerName: provider.name,
          workspaceId: this.workspace().id
        }
      })
      .closed.subscribe((result) => {
        if (result) {
          this.refresh()
        }
      })
  }

  navigateTo(toolset: IXpertToolset) {
    if (toolset.category === XpertToolsetCategoryEnum.API) {
      this.router.navigate(['/xpert/tool', toolset.id])
    } else {
      this.toolsetService
        .getOneById(toolset.id, { relations: ['tools'] })
        .pipe(
          switchMap(
            (toolset) =>
              this.dialog.open(XpertToolConfigureBuiltinComponent, {
                backdropClass: 'backdrop-blur-xs-black',
                panelClass: 'xp-overlay-pane-dialog',
                maxWidth: 'calc(100vw - 32px)',
                disableClose: true,
                data: {
                  toolset,
                  providerName: toolset.type,
                  workspaceId: this.workspace().id
                }
              }).closed
          )
        )
        .subscribe((result) => {
          if (result) {
            this.refresh()
          }
        })
    }
  }
}
