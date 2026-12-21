import { Dialog } from '@angular/cdk/dialog'
import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, model, output } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  IXpertToolset,
  PluginApplicationSetupInput,
  PluginApplicationToolsetRequirement,
  PluginApplicationToolsetSelection
} from '@xpert-ai/contracts'
import { XpI18nPipe, ZardButtonComponent, ZardSelectImports } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { getErrorMessage, injectToastr, PluginApplicationService, XpertToolsetService } from '@cloud/app/@core'

@Component({
  standalone: true,
  selector: 'xp-application-toolsets',
  imports: [FormsModule, TranslateModule, XpI18nPipe, ZardButtonComponent, ...ZardSelectImports],
  templateUrl: './app-toolsets.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ApplicationToolsetsComponent {
  readonly #destroy = inject(DestroyRef)
  readonly #dialog = inject(Dialog)
  readonly #toastr = injectToastr()
  readonly #applications = inject(PluginApplicationService)
  readonly #toolsets = inject(XpertToolsetService)
  readonly #translate = inject(TranslateService)
  readonly application = input.required<PluginApplicationSetupInput>()
  readonly editable = input(false)
  readonly requirements = input<PluginApplicationToolsetRequirement[]>([])
  readonly disabled = input(false)
  readonly selections = model<PluginApplicationToolsetSelection[]>([])
  readonly refresh = output<void>()
  readonly configuring = model(false)

  selected(key: string) {
    return this.selections().find((item) => item.key === key)?.toolsetId ?? ''
  }

  select(key: string, toolsetId: string) {
    this.selections.update((items) => [...items.filter((item) => item.key !== key), { key, toolsetId }])
  }

  async configure(requirement: PluginApplicationToolsetRequirement) {
    if (this.disabled() || this.configuring() || !requirement.providerAvailable) return
    this.configuring.set(true)
    try {
      const { pluginName, appName, installationScope } = this.application()
      const app = { pluginName, appName, ...(installationScope ? { installationScope } : {}) }
      const prepared = await firstValueFrom(this.#applications.prepare(app))
      if (this.#destroy.destroyed) return
      if (!prepared.workspaceId || !['configuring', 'failed', 'degraded'].includes(prepared.status)) {
        throw new Error(this.#translate.instant('XP.Explore.Application.Toolsets.SetupChanged'))
      }
      const toolset = requirement.configuredToolsetId
        ? await firstValueFrom(this.#toolsets.getById(requirement.configuredToolsetId, { relations: ['tools'] }))
        : undefined
      if (this.#destroy.destroyed) return
      const { XpertToolConfigureBuiltinComponent } =
        await import('@cloud/app/features/xpert/tools/builtin/configure/configure.component')
      if (this.#destroy.destroyed) return
      const dialog = this.#dialog.open<IXpertToolset | boolean>(XpertToolConfigureBuiltinComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: {
          providerName: requirement.provider,
          workspaceId: prepared.workspaceId,
          toolset,
          tools: toolset?.tools
        }
      })
      const unregister = this.#destroy.onDestroy(() => dialog.close())
      const result = await firstValueFrom(dialog.closed).finally(unregister)
      if (this.#destroy.destroyed) return
      if (result && typeof result === 'object' && result.id) {
        // Repair keeps the published graph's managed IDs; a replacement is only a source until activation.
        if (prepared.canDiscardConfiguration) {
          await firstValueFrom(this.#applications.bindToolset({ ...app, key: requirement.key, toolsetId: result.id }))
        }
        if (!this.#destroy.destroyed) this.select(requirement.key, result.id)
      }
    } catch (error) {
      if (!this.#destroy.destroyed) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (!this.#destroy.destroyed) {
        this.configuring.set(false)
        this.refresh.emit()
      }
    }
  }
}
