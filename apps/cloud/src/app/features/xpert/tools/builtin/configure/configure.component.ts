import {
  ZardIconComponent,
  ZardButtonComponent,
  XpDialogFrameImports,
  XpDialogActionGroupDirective,
  routeAnimations,
  XpI18nPipe,
  XpSpinComponent,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'

import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'

import { ChangeDetectionStrategy, Component, computed, effect, inject, model, signal } from '@angular/core'
import { toObservable } from '@angular/core/rxjs-interop'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { isToolEnabled } from '@xpert-ai/contracts'
import { omit } from 'lodash-es'
import { distinctUntilChanged, map, switchMap } from 'rxjs/operators'
import { derivedAsync } from 'ngxtension/derived-async'
import { BehaviorSubject, of } from 'rxjs'
import {
  derivedHelpUrl,
  derivedToolProvider,
  getErrorMessage,
  IBuiltinTool,
  injectHelpWebsite,
  IXpertTool,
  IXpertToolset,
  TagCategoryEnum,
  ToastrService,
  TXpertToolsetOptions,
  XpertToolsetService
} from 'apps/cloud/src/app/@core'
import { EmojiAvatarComponent } from 'apps/cloud/src/app/@shared/avatar'
import { CardUpgradeComponent } from 'apps/cloud/src/app/@shared/card'
import { environment } from '@cloud/environments/environment'
import { XpertToolBuiltinToolComponent } from '../tool/tool.component'
import { XpertToolBuiltinAuthorizeComponent } from '../authorize/authorize.component'
import { injectOrganizationId } from '@cloud/app/@core/state'

/**
 * If toolset and tool do not have id, they are considered as templates.
 */
@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    ...ZardTooltipImports,
    EmojiAvatarComponent,
    XpI18nPipe,
    XpSpinComponent,
    CardUpgradeComponent,
    XpertToolBuiltinAuthorizeComponent,
    XpertToolBuiltinToolComponent,
    ZardButtonComponent,
    ...XpDialogFrameImports,
    XpDialogActionGroupDirective
  ],
  selector: 'xpert-tool-configure-builtin',
  templateUrl: './configure.component.html',
  animations: [routeAnimations],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class XpertToolConfigureBuiltinComponent {
  eTagCategoryEnum = TagCategoryEnum
  proEnv = environment.pro

  readonly #toolsetService = inject(XpertToolsetService)
  readonly #toastr = inject(ToastrService)
  readonly #dialogRef = inject(DialogRef<IXpertToolset | boolean>)
  readonly #data = inject<{
    workspaceId: string
    providerName: string
    toolset: IXpertToolset
    tools?: IXpertTool[]
  }>(DIALOG_DATA)
  readonly organizationId = injectOrganizationId()
  readonly helpBaseUrl = injectHelpWebsite()

  readonly #refresh$ = new BehaviorSubject<void>(null)

  readonly toolset = model<IXpertToolset>(this.#data.toolset)
  readonly tools = signal<IXpertTool[]>(this.#data.tools)
  readonly providerName = signal(this.#data.providerName)
  readonly workspaceId = signal(this.#data.workspaceId)
  readonly toolsetId = computed(() => this.toolset()?.id)

  readonly #provider = derivedToolProvider(this.providerName)
  readonly provider = computed(() => this.#provider()?.provider)
  readonly pvLoading = computed(() => this.#provider()?.loading)
  readonly error = computed(() => this.#provider()?.error)
  readonly notImplemented = computed(() => this.provider()?.not_implemented)
  readonly pro = computed(() => this.provider()?.pro)
  readonly #helpUrl = computed(() => this.provider()?.help_url)
  readonly helpUrl = derivedHelpUrl(this.#helpUrl)
  readonly avatar = computed(() => {
    return (
      this.provider()?.avatar && {
        ...this.provider().avatar,
        url: this.provider().avatar.url ? this.provider().avatar.url + `?org=${this.organizationId()}` : null
      }
    )
  })

  readonly builtinTools = derivedAsync(() => {
    if (this.providerName()) {
      return this.#toolsetService.getBuiltinTools(this.providerName())
    }
    return null
  })

  readonly toolsets = derivedAsync(() => {
    if (this.providerName() && this.workspaceId() && !this.toolset()) {
      return this.#refresh$.pipe(
        switchMap(() => this.#toolsetService.getBuiltinToolInstances(this.workspaceId(), this.providerName())),
        map(({ items }) => items)
      )
    }
    return null
  })

  readonly loading = signal(false)
  readonly authorizing = signal(false)

  readonly credentials = model<Record<string, unknown>>(null)

  readonly dirty = signal<boolean>(false)

  // Check
  /**
   * At least one tool enabled
   */
  readonly atLeastOne = computed(() =>
    this.tools()?.some((tool) => isToolEnabled(tool, this.toolset()?.options?.disableToolDefault))
  )

  // Subscriptions
  private toolsSub = toObservable(this.toolsetId)
    .pipe(
      distinctUntilChanged(),
      switchMap((id) => (id ? this.#toolsetService.getToolsetTools(this.toolsetId()) : of(null)))
    )
    .subscribe((tools) => {
      if (tools) {
        this.tools.update((state) => {
          const _tools =
            state?.filter(
              (_) =>
                !_.id &&
                !tools.some((tool) => tool.name === _.name) &&
                !(_.toolsetId && _.toolsetId !== this.toolsetId())
            ) ?? []
          return _tools.concat(tools)
        })
      }
    })

  constructor() {
    effect(() => {
      if (this.builtinTools()) {
        this.tools.update((tools) =>
          tools?.map((tool) => {
            if (!tool.schema) {
              return { ...tool, schema: this.builtinTools().find((_) => _.identity.name === tool.name) }
            }
            return tool
          })
        )
      }
    })
  }

  openAuthorize(toolset?: IXpertToolset) {
    this.toolset.set(toolset)
    this.authorizing.set(true)
  }

  closeAuthorize(refresh: boolean) {
    this.authorizing.set(false)
    if (refresh) {
      this.#refresh$.next()
    }
    this.dirty.set(true)
  }

  cancel(event: MouseEvent) {
    this.#dialogRef.close(this.dirty())
    event.preventDefault()
  }

  getToolEnabled(name: string) {
    const tool = this.tools()?.find((_) => _.name === name)
    if (tool) {
      return isToolEnabled(tool, this.toolset()?.options?.disableToolDefault)
    }
    return false
  }

  setToolEnabled(name: string, enabled: boolean, tool: IBuiltinTool) {
    this.tools.update((state) => {
      const existingTool = state?.find((tool) => tool.name === name)
      if (existingTool) {
        existingTool.disabled = !enabled
        existingTool.schema = existingTool.schema || tool.schema
        return [...state]
      } else {
        return [...(state ?? []), { name, enabled, label: tool.identity.label, schema: tool.schema }]
      }
    })

    this.dirty.set(true)
  }

  save() {
    this.loading.set(true)
    const toolset = {
      ...omit(this.toolset(), 'tags'),
      tools: this.tools(),
      options: {
        ...(this.toolset().options ?? {}),
        provider: this.provider(),
        toolPositions: this.getToolPositions()
      } as TXpertToolsetOptions
    }
    this.#toolsetService.update(this.toolset().id, toolset).subscribe({
      next: () => {
        this.#toastr.success('XP.Messages.UpdatedSuccessfully', { Default: 'Updated successfully' })
        this.loading.set(false)
        this.#dialogRef.close(toolset)
      },
      error: (err) => {
        this.#toastr.error(getErrorMessage(err))
        this.loading.set(false)
      }
    })
  }

  getToolPositions() {
    return this.builtinTools().reduce((acc, tool, index) => {
      acc[tool.identity.name] = index
      return acc
    }, {})
  }
}

export function injectConfigureBuiltin() {
  const dialog = inject(Dialog)

  return (providerName: string, workspaceId: string, toolset?: IXpertToolset, tools?: IXpertTool[]) => {
    return dialog.open<IXpertToolset>(XpertToolConfigureBuiltinComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      disableClose: true,
      data: {
        providerName,
        workspaceId,
        toolset,
        tools
      }
    }).closed
  }
}
