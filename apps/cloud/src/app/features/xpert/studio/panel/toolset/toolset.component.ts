import { Dialog } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import { toSignal } from '@angular/core/rxjs-interop'
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import {
  derivedHelpUrl,
  derivedToolProvider,
  getEnabledTools,
  getErrorMessage,
  getToolLabel,
  injectHelpWebsite,
  injectToastr,
  IXpertTool,
  IXpertToolset,
  TVariableAssigner,
  TXpertTeamNode,
  XpertAPIService,
  XpertToolsetCategoryEnum,
  XpertToolsetService
} from '@cloud/app/@core'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import { XpertMCPManageComponent } from '@cloud/app/@shared/mcp'
import { XpertVariablesAssignerComponent } from '@cloud/app/@shared/xpert'
import { ZardIconComponent, CloseSvgComponent, XpSpinComponent } from '@xpert-ai/headless-ui'
import { attrModel, myRxResource, XpDensityDirective, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { isEqual, omit, uniq } from 'lodash-es'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, distinctUntilChanged, filter, map, of } from 'rxjs'
import { injectConfigureBuiltin, XpertToolConfigureBuiltinComponent, XpertToolTestComponent } from '../../../tools'
import { XpertStudioApiService } from '../../domain'
import { XpertStudioComponent } from '../../studio.component'
import { XpertStudioPanelComponent } from '../panel.component'
import { TXpertVariablesOptions } from '@cloud/app/@shared/agent'
import { ZardSwitchComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'
@Component({
  selector: 'xpert-studio-panel-toolset',
  templateUrl: './toolset.component.html',
  styleUrls: ['./toolset.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ZardIconComponent,
    CommonModule,
    FormsModule,
    TranslateModule,
    ...ZardTooltipImports,
    CloseSvgComponent,
    EmojiAvatarComponent,
    XpertToolTestComponent,
    XpDensityDirective,
    XpSpinComponent,
    XpI18nPipe,
    XpertVariablesAssignerComponent,
    ZardSwitchComponent
  ]
})
export class XpertStudioPanelToolsetComponent {
  readonly elementRef = inject(ElementRef)
  readonly xpertStudioComponent = inject(XpertStudioComponent)
  readonly panelComponent = inject(XpertStudioPanelComponent)
  readonly toolsetService = inject(XpertToolsetService)
  readonly studioService = inject(XpertStudioApiService)
  readonly xpertAPI = inject(XpertAPIService)
  readonly router = inject(Router)
  readonly dialog = inject(Dialog)
  readonly #toastr = injectToastr()
  readonly helpWebsite = injectHelpWebsite()
  readonly configureBuiltin = injectConfigureBuiltin()

  // Inputs
  readonly node = input<TXpertTeamNode>()

  // States
  readonly xpert = this.xpertStudioComponent.xpert
  readonly key = computed(() => this.node()?.key)
  readonly xpertId = computed(() => this.xpert()?.id)
  readonly workspaceId = computed(() => this.xpert()?.workspaceId)
  // Toolset node
  readonly toolset = computed(() => this.node()?.entity as IXpertToolset)
  readonly toolsetId = computed(() => this.toolset()?.id)
  readonly agentConfig = this.studioService.agentConfig
  readonly positions = computed(() => this.toolset()?.options?.toolPositions)
  readonly _tools = attrModel(this.agentConfig, 'tools')

  // Refresh toolset details
  readonly toolsetDetail = derivedAsync(() => {
    return this.toolsetId()
      ? this.studioService.getToolset(this.toolsetId()).toolset$.pipe(catchError((err) => of(null)))
      : of(null)
  })

  readonly providerName = computed(() => this.toolset().type)
  readonly #provider = derivedToolProvider(this.providerName)

  readonly provider = computed(() => this.#provider()?.provider)
  readonly needSandbox = computed(() => this.toolsetDetail()?.options?.needSandbox)
  readonly helpUrl = derivedHelpUrl(() => this.provider()?.help_url || '/docs/ai/tool/')

  // Not initialized, needs to be reconfigured
  readonly isTemplate = computed(() => this.toolset() && !this.toolsetDetail())

  readonly toolsets = derivedAsync(() => {
    if (this.providerName() && this.isTemplate()) {
      return this.toolsetService
        .getBuiltinToolInstances(this.workspaceId(), this.providerName())
        .pipe(map(({ items }) => items))
    }
    return null
  })

  readonly tools = computed(() =>
    getEnabledTools(this.toolsetDetail())?.map((tool) => ({ tool, label: getToolLabel(tool) }))
  )

  readonly expandTools = signal<Record<string, boolean>>({})

  readonly connections = toSignal(
    this.studioService.savedEvent$.pipe(
      filter((value) => value),
      map(() => {
        return this.studioService
          .viewModel()
          .connections.filter((c) => c.from.startsWith(this.key()) || c.to.startsWith(this.key()))
          .map((c) => c.key)
      }),
      distinctUntilChanged(isEqual)
    )
  )
  readonly varOptions = computed<TXpertVariablesOptions>(() => {
    return {
      xpertId: this.xpertId(),
      type: 'output',
      environmentId: this.studioService.environmentId(),
      connections: this.connections()
    }
  })

  readonly #variables = myRxResource({
    request: () =>
      ({
        xpertId: this.xpertId(),
        type: 'output',
        environmentId: this.studioService.environmentId(),
        connections: this.connections()
      }) as TXpertVariablesOptions,
    loader: ({ request }) => {
      return request ? this.xpertAPI.getNodeVariables(request) : of(null)
    }
  })
  readonly variables = this.#variables.value

  readonly #loading = signal(false)
  readonly loading = computed(() => this.#loading() || this.#variables.status() === 'loading')

  constructor() {
    effect(() => {
      // console.log(this.node()?.entity)
    })
  }

  refresh() {
    this.#loading.set(true)
    this.studioService.refreshToolset(this.toolsetId())
    this.toolsetService.getOneById(this.toolsetId(), {}).subscribe({
      next: (toolset) => {
        this.#loading.set(false)
        this.studioService.updateToolset(this.node().key, toolset)
      },
      error: (error) => {
        this.#loading.set(false)
        this.#toastr.error(getErrorMessage(error))
      }
    })
  }

  getSensitive(name: string) {
    return this.agentConfig()?.interruptBefore?.includes(name)
  }

  updateSensitive(name: string, value: boolean) {
    const interruptBefore = value
      ? uniq([...(this.agentConfig()?.interruptBefore ?? []), name])
      : (this.agentConfig()?.interruptBefore?.filter((_) => _ !== name) ?? [])
    this.studioService.updateXpertAgentConfig({
      interruptBefore
    })
  }

  getInterruptAfter(name: string) {
    return this.agentConfig()?.interruptAfter?.includes(name) ?? false
  }

  updateInterruptAfter(name: string, enabled: boolean) {
    const current = this.agentConfig()?.interruptAfter ?? []
    this.studioService.updateXpertAgentConfig({
      interruptAfter: enabled ? uniq([...current, name]) : current.filter((item) => item !== name)
    })
  }

  isEnd(name: string) {
    return this.agentConfig()?.endNodes?.includes(name)
  }

  updateEnd(name: string, value: boolean) {
    const endNodes = value
      ? uniq([...(this.agentConfig()?.endNodes ?? []), name])
      : (this.agentConfig()?.endNodes?.filter((_) => _ !== name) ?? [])
    this.studioService.updateXpertAgentConfig({ endNodes })
  }

  toolMemory(name: string) {
    return this._tools()?.[name]?.memories
  }

  toggleToolMemory(name: string, value: boolean) {
    this._tools.update((state) => {
      return {
        ...(state ?? {}),
        [name]: {
          ...(state?.[name] ?? {}),
          memories: value ? [] : null
        }
      }
    })
  }

  updateToolMemory(name: string, value: TVariableAssigner[]) {
    const state = this._tools()
    this.studioService.updateXpertAgentConfig({
      tools: {
        ...(state ?? {}),
        [name]: {
          ...(state?.[name] ?? {}),
          memories: value
        }
      }
    })
  }

  getToolDescription(name: string, tool: IXpertTool) {
    return this._tools()?.[name]?.description || tool.description
  }
  updateToolDescription(name: string, description: string) {
    this._tools.update((state) => {
      return {
        ...(state ?? {}),
        [name]: {
          ...(state?.[name] ?? {}),
          description
        }
      }
    })
  }

  configureToolBuiltin() {
    const providerName = this.toolset().type
    this.configureBuiltin(
      providerName,
      this.xpert().workspaceId,
      omit(this.toolset(), 'id', 'tools'),
      this.toolset().tools?.map((tool) => omit(tool, 'id', 'toolsetId'))
    ).subscribe((toolset) => {
      if (toolset && toolset.id) {
        this.useToolset(toolset)
      }
    })
  }

  /**
   * Use the toolset to replace toolset template
   *
   * @param toolset
   */
  useToolset(toolset: IXpertToolset) {
    this.#loading.set(true)
    // Get the toolset details (with tools)
    this.toolsetService.getOneById(toolset.id, {}).subscribe({
      next: (toolset) => {
        this.#loading.set(false)
        this.studioService.replaceToolset(this.toolset().key || this.toolset().id, toolset)
      },
      error: (err) => {
        this.#loading.set(false)
        this.#toastr.error(getErrorMessage(err))
      }
    })
  }

  toggleExpand(name: string) {
    this.expandTools.update((state) => ({ ...state, [name]: !state[name] }))
  }

  closePanel() {
    this.panelComponent.close()
  }

  edit() {
    const toolset = this.toolsetDetail()
    if (toolset.category === XpertToolsetCategoryEnum.API) {
      this.router.navigate(['/xpert/tool', toolset.id])
    } else if (toolset.category === XpertToolsetCategoryEnum.MCP) {
      this.dialog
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
      // this.router.navigate(['/xpert/tool', toolset.id])
    } else {
      this.dialog
        .open(XpertToolConfigureBuiltinComponent, {
          backdropClass: 'backdrop-blur-xs-black',
          panelClass: 'xp-overlay-pane-dialog',
          maxWidth: 'calc(100vw - 32px)',
          disableClose: true,
          data: {
            toolset,
            providerName: toolset.type,
            workspaceId: this.workspaceId()
          }
        })
        .closed.subscribe((result) => {
          if (result) {
            this.refresh()
          }
        })
    }
  }

  moveToNode() {
    this.xpertStudioComponent.centerGroupOrNode(this.key())
  }

  saveDefaultParameters(event) {
    // @todo 未完成
  }
}
