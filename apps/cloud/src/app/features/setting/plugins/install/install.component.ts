import {
  ZardIconComponent,
  ZardButtonComponent,
  XpDialogFrameImports,
  XpSpinComponent,
  myRxResource
} from '@xpert-ai/headless-ui'

import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'

import { Component, computed, effect, inject, Injector, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import { getErrorMessage, injectHelpWebsite } from '@cloud/app/@core'
import { PluginComponent, TPlugin } from '@cloud/app/@shared/plugins'
import { injectActiveScope, injectPluginAPI, injectScopeLevel, Store } from '@cloud/app/@core/state'
import { IPluginInstallResult, PLUGIN_LEVEL, RequestScopeLevel } from '@xpert-ai/contracts'
import { TranslateModule } from '@ngx-translate/core'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'

export type PluginInstallResult = {
  action: 'installed'
  pluginName?: string
  packageName?: string | null
  restartRequired?: boolean
}

type PluginInstallDialogData = {
  plugin: TPlugin
  reload: () => void
  refreshStrategies?: () => void
  tenantScope?: boolean
}

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    TranslateModule,
    FormsModule,
    XpSpinComponent,
    PluginComponent,
    ZardButtonComponent,
    ...XpDialogFrameImports
  ],
  selector: 'xp-settings-plugin-install',
  templateUrl: './install.component.html'
})
export class PluginInstallComponent {
  readonly #dialogRef = inject<DialogRef<PluginInstallResult | undefined>>(DialogRef)
  readonly #data = inject<PluginInstallDialogData>(DIALOG_DATA)
  readonly #injector = inject(Injector)
  readonly #router = inject(Router)
  readonly #store = inject(Store)
  readonly installHelpUrl = injectHelpWebsite('/docs/plugin/install')
  readonly pluginAPI = injectPluginAPI()
  readonly #activeScope = injectActiveScope()
  readonly scopeLevel = injectScopeLevel()

  readonly tenantScope = this.#data.tenantScope === true
  readonly plugin = signal(this.#data.plugin)
  readonly pluginName = computed(() => this.plugin()?.name)
  readonly #installedPlugin = myRxResource({
    request: () => {
      return {
        authenticated: !!this.#store.token,
        scope: this.#activeScope(),
        name: this.pluginName()
      }
    },
    loader: ({ request }) => {
      return request.authenticated && request.name ? this.pluginAPI.getByNames([request.name], this.tenantScope) : null
    }
  })
  readonly installed = computed(() => this.#installedPlugin.value()?.[0])
  readonly installedVersion = computed(() => this.installed()?.meta?.version)
  readonly latestVersion = signal<string | null>(null)
  readonly pluginVersion = computed(() => this.latestVersion() ?? this.plugin()?.version)
  readonly systemPluginUnavailableInCurrentScope = computed(
    () =>
      !!this.#store.token &&
      (this.plugin()?.level === PLUGIN_LEVEL.SYSTEM || this.plugin()?.level === PLUGIN_LEVEL.TENANT) &&
      this.scopeLevel() !== RequestScopeLevel.TENANT &&
      !this.tenantScope
  )

  readonly status = signal<'idle' | 'installing' | 'installed' | 'error'>('idle')
  readonly error = signal<string | null>(null)
  readonly restartRequired = signal(false)

  constructor() {
    effect((onCleanup) => {
      const name = this.pluginName()
      if (!name) {
        this.latestVersion.set(null)
        return
      }

      let cancelled = false
      onCleanup(() => {
        cancelled = true
      })

      const encoded = encodeURIComponent(name)
      fetch(`https://registry.npmjs.org/${encoded}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled) return
          const latest = data?.['dist-tags']?.latest
          this.latestVersion.set(latest ?? null)
        })
        .catch(() => {
          if (!cancelled) {
            this.latestVersion.set(null)
          }
        })
    })
  }

  close() {
    this.#dialogRef.close(this.hasInstalledPlugin() ? this.createInstallResult() : undefined)
  }

  install() {
    if (!this.#store.token) {
      const returnUrl = this.resolveReturnUrl()
      this.#dialogRef.close()
      void this.#router.navigate(['/auth/login'], {
        queryParams: { returnUrl }
      })
      return
    }

    if (this.systemPluginUnavailableInCurrentScope()) {
      return
    }

    this.status.set('installing')
    this.error.set(null)
    this.pluginAPI
      .install(
        {
          pluginName: this.pluginName(),
          version: this.pluginVersion()
        },
        this.tenantScope
      )
      .subscribe({
        next: (result) => void this.handleInstallSuccess(result),
        error: (err) => {
          this.error.set(getErrorMessage(err))
          this.status.set('error')
        }
      })
  }

  restartNow() {
    this.close()
    setTimeout(() => void this.runtimeRestart.confirmAndRestart())
  }

  get runtimeRestart() {
    return this.#injector.get(PluginRuntimeRestartService)
  }

  private handleInstallSuccess(result: IPluginInstallResult) {
    const pluginName = result.packageName || result.name || this.pluginName()
    if (result.runtimeConvergence) {
      this.runtimeRestart.trackPluginConvergence(
        result.runtimeConvergence,
        pluginName,
        result.runtimeRequirements ?? []
      )
    }
    this.status.set('installed')
    this.restartRequired.set(result.restartRequired === true)
    if (result.restartRequired) {
      this.runtimeRestart.markRequired(pluginName, result.runtimeRequirements)
    }
    this.#installedPlugin.reload()
    this.#data.reload()
    if (!result.restartRequired) {
      this.#data.refreshStrategies?.()
    }
  }

  private hasInstalledPlugin() {
    return this.status() === 'installed' || !!this.installed()
  }

  private resolveReturnUrl(): string {
    const currentUrl = this.#router.url
    return currentUrl.startsWith('/') && !currentUrl.startsWith('//') ? currentUrl : '/plugins?category=marketplace'
  }

  private createInstallResult(): PluginInstallResult {
    const plugin = this.plugin() as (TPlugin & { packageName?: string | null }) | undefined
    return {
      action: 'installed',
      pluginName: this.pluginName(),
      packageName: plugin?.packageName ?? plugin?.name ?? null,
      restartRequired: this.restartRequired()
    }
  }
}
