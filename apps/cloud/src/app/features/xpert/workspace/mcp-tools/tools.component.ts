import { Dialog } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { CdkMenuModule } from '@angular/cdk/menu'

import { booleanAttribute, ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterModule } from '@angular/router'
import {
  ZardIconComponent,
  XpDynamicGridDirective,
  injectConfirmUnique,
  XpCommonModule,
  XpI18nPipe,
  DisplayBehaviour
} from '@xpert-ai/headless-ui'

import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { CardCreateComponent } from 'apps/cloud/src/app/@shared/card'
import { ToolsetCardComponent } from 'apps/cloud/src/app/@shared/xpert'
import { isNil, omitBy } from 'lodash-es'
import { NGXLogger } from 'ngx-logger'
import { derivedAsync } from 'ngxtension/derived-async'
import { BehaviorSubject, EMPTY } from 'rxjs'
import { map, switchMap } from 'rxjs/operators'
import {
  IXpertMCPTemplate,
  IXpertToolset,
  OrderTypeEnum,
  routeAnimations,
  TMCPServer,
  ToastrService,
  XpertTemplateService,
  XpertToolsetCategoryEnum,
  XpertToolsetService,
  XpertTypeEnum
} from '../../../../@core'
import { AppService } from '../../../../app.service'
import { onWorkspaceLaunch } from '../workspace-launch'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { injectQueryParams } from 'ngxtension/inject-query-params'
import { MCPImportJsonComponent, MCPMarketplaceComponent, XpertMCPManageComponent } from '@cloud/app/@shared/mcp'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    ReactiveFormsModule,
    RouterModule,
    DragDropModule,
    CdkMenuModule,
    RouterModule,
    TranslateModule,
    XpDynamicGridDirective,
    XpCommonModule,
    CardCreateComponent,
    ToolsetCardComponent,
    MCPMarketplaceComponent
  ],
  selector: 'xpert-workspace-mcp-tools',
  templateUrl: './tools.component.html',
  styleUrl: 'tools.component.scss',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertWorkspaceMCPToolsComponent {
  DisplayBehaviour = DisplayBehaviour
  eXpertTypeEnum = XpertTypeEnum

  readonly appService = inject(AppService)
  readonly router = inject(Router)
  readonly route = inject(ActivatedRoute)
  readonly logger = inject(NGXLogger)
  readonly #dialog = inject(Dialog)
  readonly #toastr = inject(ToastrService)
  readonly #translate = inject(TranslateService)
  readonly toolsetService = inject(XpertToolsetService)
  readonly templateService = inject(XpertTemplateService)
  readonly homeComponent = inject(XpertWorkspaceHomeComponent)
  readonly i18n = new XpI18nPipe()
  readonly queryCategory = injectQueryParams('category')
  readonly confirmUnique = injectConfirmUnique()

  // Inputs
  readonly inline = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })

  // States
  readonly isMobile = this.appService.isMobile
  readonly lang = this.appService.lang

  readonly workspace = this.homeComponent.workspace
  readonly workspaceId = computed(() => this.workspace()?.id)
  readonly type = this.homeComponent.type
  readonly tags = this.homeComponent.tags
  readonly builtinTags = this.homeComponent.toolTags
  readonly searchText = this.homeComponent.searchText

  readonly refresh$ = new BehaviorSubject<void>(null)

  readonly #toolsets = derivedAsync(() => {
    const where = {
      category: XpertToolsetCategoryEnum.MCP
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

  constructor() {
    onWorkspaceLaunch(this.homeComponent, 'mcp', {
      create: () => this.createTool(),
      items: () => this.toolsets(),
      open: (item) => this.openToolset(item)
    })
    //
  }

  refresh() {
    this.refresh$.next()
  }

  createTool(template?: IXpertMCPTemplate) {
    let toolset: Partial<IXpertToolset> = null
    let mcpServer: TMCPServer = null
    if (template) {
      mcpServer = template.server
      toolset = {
        name: template.name,
        description: template.description,
        category: XpertToolsetCategoryEnum.MCP,
        type: template.server.type,
        schema: JSON.stringify({ mcpServers: { '': mcpServer } })
      }
      if (typeof template.icon === 'string') {
        toolset.avatar = {
          url: template.icon
        }
      }
    }
    this.#dialog
      .open(XpertMCPManageComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: {
          workspaceId: this.workspaceId(),
          toolset
        }
      })
      .closed.subscribe({
        next: (saved) => {
          if (saved) {
            this.refresh()
          }
        }
      })
  }

  importFromJson(event: Event) {
    event.stopPropagation()
    this.#dialog
      .open<
        Partial<IXpertToolset>
      >(MCPImportJsonComponent, { backdropClass: 'backdrop-blur-xs-black', panelClass: 'xp-overlay-pane-dialog', maxWidth: 'calc(100vw - 32px)', disableClose: true })
      .closed.subscribe({
        next: (toolset) => {
          if (toolset) {
            this.#dialog
              .open(XpertMCPManageComponent, {
                backdropClass: 'backdrop-blur-xs-black',
                panelClass: 'xp-overlay-pane-dialog',
                maxWidth: 'calc(100vw - 32px)',
                disableClose: true,
                data: {
                  workspaceId: this.workspaceId(),
                  toolset
                }
              })
              .closed.subscribe({
                next: (saved) => {
                  if (saved) {
                    this.refresh()
                  }
                }
              })
          }
        }
      })
  }

  openToolset(toolset: IXpertToolset) {
    this.#dialog
      .open(XpertMCPManageComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: {
          workspaceId: this.workspaceId(),
          toolsetId: toolset.id
        }
      })
      .closed.subscribe({
        next: (saved) => {
          if (saved) {
            this.refresh()
          }
        }
      })
  }
}
