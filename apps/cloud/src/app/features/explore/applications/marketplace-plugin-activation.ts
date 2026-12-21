import { HttpErrorResponse } from '@angular/common/http'
import { DestroyRef, Injectable, inject, signal } from '@angular/core'
import { TranslateService } from '@ngx-translate/core'
import { firstValueFrom, timeout, TimeoutError } from 'rxjs'
import { getErrorMessage } from '@cloud/app/@core'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import type { SetupApplicationCatalogItem } from '@xpert-ai/contracts'

export type PluginActivation = {
  stage: 'installing' | 'waiting_restart' | 'activating' | 'failed'
  busy: boolean
  error?: string
}

/** An explicit marketplace confirmation installs the package once. Only reads are retried during activation. */
@Injectable()
export class MarketplacePluginActivation {
  readonly runtime = inject(PluginRuntimeRestartService)
  private readonly applications = inject(PluginApplicationService)
  private readonly translate = inject(TranslateService)
  readonly progress = signal<Record<string, PluginActivation>>({})
  private readonly destroy = inject(DestroyRef)

  async install(item: SetupApplicationCatalogItem, active: () => boolean) {
    const { id, pluginName, appName } = item
    if (!active() || this.progress()[id]?.busy) return false
    const set = (stage: PluginActivation['stage'], error?: string) =>
      this.progress.update((value) => ({ ...value, [id]: { stage, busy: stage !== 'failed', error } }))
    set('installing')
    try {
      const result = await firstValueFrom(this.applications.ensureMarketplacePlugin(pluginName, appName))
      if (!active()) return false
      if (!result.success) throw new Error(this.translate.instant('XP.Onboarding.ApplicationSetupFailed'))
      if (result.runtimeConvergence)
        this.runtime.trackPluginConvergence(result.runtimeConvergence, pluginName, result.runtimeRequirements ?? [])
      if (result.restartRequired) this.runtime.markRequired(pluginName, result.runtimeRequirements)
      while (active()) {
        const pending = this.runtime.pending()
        const owns = pending?.pluginNames.includes(pluginName)
        if (owns && pending.error) throw new Error(pending.error)
        const waiting =
          (owns || this.runtime.convergence()?.pluginNames.includes(pluginName)) && this.runtime.requiresManualRestart()
        set(waiting ? 'waiting_restart' : 'activating')
        try {
          const cards = await firstValueFrom(this.applications.getCards().pipe(timeout(10000)))
          if (cards.some((card) => card.application.pluginName === pluginName && card.application.appName === appName))
            return active()
        } catch (error) {
          if (
            !(
              error instanceof TimeoutError ||
              (error instanceof HttpErrorResponse && [0, 404, 500, 502, 503, 504].includes(error.status))
            )
          )
            throw error
        }
        if (!active()) return false
        await new Promise<void>((resolve) => setTimeout(resolve, waiting ? 5000 : 1500))
      }
    } catch (error) {
      if (active()) set('failed', getErrorMessage(error))
    } finally {
      if (!this.destroy.destroyed && this.progress()[id]?.busy)
        this.progress.update((value) => {
          const next = { ...value }
          delete next[id]
          return next
        })
    }
    return false
  }
}
