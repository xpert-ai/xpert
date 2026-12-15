import {
  ZardIconComponent,
  ZardButtonComponent,
  XpDialogFrameImports,
  XpDialogActionGroupDirective,
  ZardInputDirective,
  attrModel,
  linkedModel,
  ListSlideStaggerAnimation,
  XpDensityDirective,
  injectConfirmDelete,
  injectConfirmUnique,
  XpSpinComponent,
  ZardSwitchComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { CdkListboxModule } from '@angular/cdk/listbox'
import { CdkMenuModule } from '@angular/cdk/menu'

import { Component, computed, effect, ElementRef, HostListener, inject, signal } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import {
  EnvironmentService,
  getErrorMessage,
  IEnvironment,
  IMcpConsumerServerCapabilities,
  injectToastr,
  isToolEnabled,
  IXpertTool,
  IXpertToolset,
  MCPServerType,
  TagCategoryEnum,
  TMCPSchema,
  TMCPServer,
  TToolParameter,
  XpertToolsetCategoryEnum,
  XpertToolsetService,
  XpertWorkspaceService
} from '@cloud/app/@core'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { isEqual, omit } from 'lodash-es'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, firstValueFrom, map, of, startWith, tap } from 'rxjs'
import { EmojiAvatarComponent } from '../../avatar'
import { TagSelectComponent } from '../../tag'
import { XpertToolNameInputComponent } from '../../xpert'
import { hasMcpUrlCredentials } from '../mcp-server-config'
import { McpSetupComponent } from './setup.component'
import { MCPServerFormComponent } from '../server/server.component'
import { MCPToolsetToolTestComponent } from '../tool-test'
export type TXpertMCPManageComponentRet =
  | {
      saved?: boolean
      deleted?: boolean
      toolset?: Partial<IXpertToolset>
    }
  | undefined

@Component({
  selector: 'xpert-mcp-manage',
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    CdkMenuModule,
    CdkListboxModule,
    DragDropModule,
    ...ZardTooltipImports,
    EmojiAvatarComponent,
    XpSpinComponent,
    XpDensityDirective,
    TagSelectComponent,
    MCPServerFormComponent,
    McpSetupComponent,
    MCPToolsetToolTestComponent,
    XpertToolNameInputComponent,
    ZardSwitchComponent,
    ZardButtonComponent,
    ...XpDialogFrameImports,
    XpDialogActionGroupDirective,
    ZardInputDirective
  ],
  host: { class: 'block min-w-0' },
  templateUrl: './manage.component.html',
  animations: [ListSlideStaggerAnimation]
})
export class XpertMCPManageComponent {
  eTagCategoryEnum = TagCategoryEnum

  readonly #dialog = inject(Dialog)
  readonly #dialogRef = inject(DialogRef<TXpertMCPManageComponentRet>)
  readonly #data = inject<{ workspaceId: string; toolsetId: string; toolset: Partial<IXpertToolset> }>(DIALOG_DATA)
  readonly toolsetService = inject(XpertToolsetService)
  readonly environmentService = inject(EnvironmentService)
  readonly #translate = inject(TranslateService)
  readonly #toastr = injectToastr()
  readonly #router = inject(Router)
  readonly elementRef = inject(ElementRef)
  readonly confirmName = injectConfirmUnique()
  readonly confirmDelete = injectConfirmDelete()

  readonly workspaceId = signal(this.#data.workspaceId)
  readonly #workspaces = inject(XpertWorkspaceService)
  readonly canManage = derivedAsync(() => {
    const id = this.workspaceId()
    if (!id) return of(false)
    return this.#workspaces.getAllMy().pipe(
      map(({ items }) => !!items.find((i) => i.id === id)?.capabilities?.canManage),
      catchError(() => of(false))
    )
  })
  readonly toolsetId = signal(this.#data.toolsetId)
  readonly #loading = signal(false)

  readonly #toolset = derivedAsync<{ toolset: IXpertToolset; loading: boolean }>(() =>
    this.toolsetId()
      ? this.toolsetService.getOneById(this.toolsetId(), { relations: ['tools'] }).pipe(
          map((toolset) => {
            const positions = toolset.options?.toolPositions
            toolset.tools =
              positions && toolset.tools
                ? toolset.tools.sort((a, b) => (positions[a.name] ?? Infinity) - (positions[b.name] ?? Infinity))
                : toolset.tools
            return { toolset, loading: false }
          }),
          startWith({ toolset: null, loading: true })
        )
      : of(null)
  )
  readonly environment = derivedAsync<IEnvironment>(() =>
    this.workspaceId() ? this.environmentService.getDefaultByWorkspace(this.workspaceId()) : of(null)
  )

  readonly loading = computed(() => this.#loading() || this.#toolset()?.loading)
  readonly dirty = signal(false)

  readonly toolset = linkedModel({
    initialValue: null,
    compute: () => this.#toolset()?.toolset ?? this.#data.toolset,
    update: (value) => {
      this.dirty.set(true)
    }
  })

  readonly avatar = linkedModel({
    initialValue: null,
    compute: () => this.toolset()?.avatar,
    update: (avatar) => {
      this.toolset.update((state) => ({ ...(state ?? {}), avatar }))
    }
  })
  readonly name = linkedModel({
    initialValue: null,
    compute: () => this.toolset()?.name,
    update: (name) => {
      this.toolset.update((state) => ({ ...(state ?? {}), name }))
    }
  })
  readonly description = linkedModel({
    initialValue: null,
    compute: () => this.toolset()?.description,
    update: (description) => {
      this.toolset.update((state) => ({ ...(state ?? {}), description }))
    }
  })

  readonly tags = linkedModel({
    initialValue: null,
    compute: () => this.toolset()?.tags,
    update: (tags) => {
      this.toolset.update((state) => ({ ...(state ?? {}), tags }))
    }
  })

  readonly privacyPolicy = attrModel(this.toolset, 'privacyPolicy')
  readonly customDisclaimer = attrModel(this.toolset, 'customDisclaimer')

  readonly tools = linkedModel({
    initialValue: null,
    compute: () => this.toolset()?.tools?.filter((_) => !_.deletedAt),
    update: (tools) => {
      this.toolset.update((state) => ({ ...(state ?? {}), tools }))
    }
  })

  readonly disableToolDefault = linkedModel({
    initialValue: null,
    compute: () => this.toolset()?.options?.disableToolDefault,
    update: (disableToolDefault) => {
      this.toolset.update((state) => ({ ...(state ?? {}), options: { ...(state?.options ?? {}), disableToolDefault } }))
    }
  })

  readonly toolPositions = linkedModel({
    initialValue: null,
    compute: () => this.toolset()?.options?.toolPositions,
    update: (value) => {
      this.toolset.update((state) => ({
        ...(state ?? {}),
        options: { ...(state?.options ?? {}), toolPositions: value }
      }))
    }
  })

  readonly mcpServer = computed(
    () => {
      if (!this.toolset()?.schema) {
        return {
          type: MCPServerType.HTTP
        }
      }
      const schema = JSON.parse(this.toolset().schema) as TMCPSchema

      return (schema.servers ?? schema.mcpServers)?.['']
    },
    { equal: isEqual }
  )

  /**
   * Selected tool's name
   */
  readonly selectedTool = signal<string>(null)
  readonly toolsDirty = signal(false)

  readonly tool = linkedModel({
    initialValue: null,
    compute: () => (this.selectedTool() ? this.toolset()?.tools?.find((_) => _.name === this.selectedTool()) : null),
    update: (tool) => {
      this.toolset.update((state) => {
        const tools = [...(state.tools ?? [])]
        const index = tools.findIndex((_) => _.name === this.selectedTool())
        tools[index] = tool
        return { ...(state ?? {}), tools }
      })
    }
  })

  // Status
  readonly atLeastOne = computed(() => this.tools()?.some((_) => isToolEnabled(_, this.disableToolDefault())))
  readonly quick = signal(
    !!this.#data.workspaceId &&
      !this.#data.toolsetId &&
      !this.#data.toolset?.id &&
      this.mcpServer()?.type === MCPServerType.HTTP &&
      this.mcpServer()?.auth?.type !== 'connector'
  )
  readonly canSave = computed(
    () =>
      this.name() &&
      !hasMcpUrlCredentials(this.mcpServer()?.url) &&
      (this.atLeastOne() ||
        this.capabilityServers().some(
          (s) => s.resources.length || s.resourceTemplates.length || s.prompts.length || s.apps.length
        ))
  )
  readonly saved = signal(false)
  readonly capabilityLoading = signal(false)
  readonly capabilityError = signal<string>(null)
  readonly capabilityServers = signal<IMcpConsumerServerCapabilities[]>([])

  constructor() {
    // effect(() => {
    //   console.log(this.toolsDirty(), this.dirty())
    // })
  }

  selectTool(tool: IXpertTool) {
    this.selectedTool.set(tool?.name)
  }

  async discoverCapabilities() {
    const workspaceId = this.workspaceId()
    const toolsetId = this.toolsetId() ?? this.toolset()?.id
    if (!workspaceId || !toolsetId) return
    this.capabilityLoading.set(true)
    this.capabilityError.set(null)
    try {
      this.capabilityServers.set(
        await firstValueFrom(this.toolsetService.discoverMcpCapabilities(workspaceId, toolsetId))
      )
    } catch (error) {
      this.capabilityError.set(getErrorMessage(error))
    } finally {
      this.capabilityLoading.set(false)
    }
  }

  updateTool(value: Partial<IXpertTool>) {
    this.tool.update((state) => ({ ...state, ...value }))
    this.toolsDirty.set(true)
  }

  /**
   * Update parameter of tool
   *
   * @param name Name of parameter
   * @param parameter New value of parameter
   */
  updateParameter(name: string, parameter: Partial<TToolParameter>) {
    this.tool.update((tool) => {
      const parameters = tool.schema?.parameters ?? []
      const j = parameters.findIndex((_) => _.name === name)
      if (j > -1) {
        parameters[j] = {
          ...parameters[j],
          ...parameter
        }
      } else {
        parameters.push({
          name,
          ...parameter
        })
      }
      return {
        ...tool,
        schema: {
          ...(tool.schema ?? {}),
          parameters: [...parameters]
        }
      }
    })

    this.toolsDirty.set(true)
  }

  saveParametersAsDefault(parameters: Record<string, unknown>) {
    this.updateTool({ parameters })
  }

  updateMcpServer(event: TMCPServer) {
    this.capabilityServers.set([])
    this.toolset.update((toolset) => {
      const schema: TMCPSchema = toolset?.schema ? JSON.parse(toolset.schema) : {}
      const key = schema.servers ? 'servers' : 'mcpServers'
      return {
        ...toolset,
        schema: JSON.stringify({ ...schema, [key]: { ...schema[key], '': event } })
      }
    })
    this.toolsDirty.set(true)
  }

  /**
   * Sync update the latest tool list
   */
  onToolsChange(tools: IXpertTool[]) {
    // A connection test only previews remote tools. Existing catalogs change through the manager action.
    if (this.toolset()?.id && !this.toolset().options?.pluginManaged) return
    this.tools.update((state) => {
      if (state?.length) {
        tools.forEach((tool) => {
          const index = state.findIndex((item) => item.name === tool.name)
          if (index > -1) {
            state[index] = {
              ...state[index],
              ...tool
            }
          } else {
            state.push(tool)
          }
        })

        state = state.filter((tool) => tools.some((t) => t.name === tool.name))
      } else {
        state = tools
      }

      return [...state]
    })
    this.toolsDirty.set(true)
  }

  upsertToolset() {
    if (!this.canSave()) return
    this.#loading.set(true)
    ;(this.toolset().id
      ? this.saveToolset()
      : this.createToolset().pipe(tap((toolset) => this.toolset.update((state) => ({ ...state, id: toolset.id }))))
    ).subscribe({
      next: () => {
        this.#toastr.success('XP.Messages.UpdatedSuccessfully', { Default: 'Updated Successfully!' })
        this.#loading.set(false)
        setTimeout(() => {
          this.dirty.set(false)
          this.toolsDirty.set(false)
          this.saved.set(true)
        })
      },
      error: (error) => {
        this.#toastr.error(getErrorMessage(error))
        this.#loading.set(false)
      }
    })
  }

  createToolset() {
    return this.toolsetService.create({
      ...this.toolset(),
      workspaceId: this.workspaceId(),
      category: XpertToolsetCategoryEnum.MCP,
      type: this.mcpServer()?.type
    })
  }

  saveToolset() {
    let value: Partial<IXpertToolset> = this.toolset()
    if (this.toolsDirty()) {
      value.tools = this.toolset().tools.filter((_) => !_.deletedAt)
      const toolPositions = {}
      value.tools.forEach((_, index) => {
        toolPositions[_.name] = index
      })
      value.options = {
        ...(value.options ?? {}),
        toolPositions
      }
    } else {
      value = omit(value, 'tools')
    }

    return this.toolsetService.update(this.toolset().id, value)
  }

  deleteToolset() {
    const toolset = this.toolset()
    this.confirmDelete(
      {
        value: toolset.name,
        information: this.#translate.instant('XP.Xpert.DeleteAllTools', { Default: 'Delete all tools of toolset' })
      },
      this.toolsetService.delete(toolset.id)
    ).subscribe({
      next: () => {
        this.#toastr.success('XP.Messages.DeletedSuccessfully', { Default: 'Deleted successfully!' }, toolset.name)
        this.#dialogRef.close({ deleted: true })
      },
      error: (error) => {
        this.#toastr.error(getErrorMessage(error))
      }
    })
  }

  close() {
    this.#dialogRef.close({ saved: this.saved(), toolset: this.toolset() })
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscKeydownHandler(event: Event) {
    const element = this.elementRef.nativeElement as HTMLElement
    if (!this.quick() && document.activeElement && element.contains(document.activeElement)) {
      this.close()
    }
  }
}
