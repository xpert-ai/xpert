import { HttpErrorResponse } from '@angular/common/http'
import { Dialog, DialogRef } from '@angular/cdk/dialog'
import { DestroyRef, Injectable, Injector, inject, signal } from '@angular/core'
import { TranslateService } from '@ngx-translate/core'
import type {
  PluginApplicationDetail,
  PluginApplicationStatusSummary,
  SetupApplicationCatalogItem
} from '@xpert-ai/contracts'
import { firstValueFrom, timeout, TimeoutError } from 'rxjs'
import { getErrorMessage } from '@cloud/app/@core'
import { PluginApplicationService } from './plugin-application.service'
import { SetupApplicationsService } from './setup-applications.service'
import { PluginRuntimeRestartService } from './plugin-runtime-restart.service'
import { applicationSetupDefaults } from './setup-application-defaults'
import { SetupApplicationFlowService, type SetupApplicationFlow } from './setup-application-flow.service'

export type ApplicationSetupStage = SetupApplicationFlow['phase'] | 'ready'
export interface ApplicationSetupProgress {
  stage: ApplicationSetupStage
  busy: boolean
  error?: string
}

/** Both guides keep setup on their cards. Persisted intent survives reloads; uncertain writes are observed first. */
@Injectable()
export class SetupApplicationCoordinator {
  readonly #api = inject(SetupApplicationsService)
  readonly #applications = inject(PluginApplicationService)
  readonly #flows = inject(SetupApplicationFlowService)
  readonly #destroy = inject(DestroyRef)
  readonly #translate = inject(TranslateService)
  readonly #dialog = inject(Dialog)
  readonly #injector = inject(Injector)
  readonly runtime = inject(PluginRuntimeRestartService)
  readonly progress = signal<Record<string, ApplicationSetupProgress>>({})
  readonly completedRevision = signal(0)
  readonly applicationRevisions = signal<Record<string, number>>({})
  readonly #running = new Set<string>()
  readonly #wake = new Set<() => void>()
  readonly #dialogs = new Set<DialogRef<PluginApplicationStatusSummary>>()
  readonly #configuring = new Set<string>()
  #restart: Promise<void> | null = null

  constructor() {
    this.#destroy.onDestroy(() => {
      for (const wake of this.#wake) wake()
      for (const dialog of this.#dialogs) dialog.close()
    })
  }

  resume(item: SetupApplicationCatalogItem, mode: 'dialog' | 'inline' | 'recheck' = 'dialog') {
    const flow = this.#flows.get(item.pluginName, item.appName)
    if (!flow || item.availability === 'unavailable') return
    if (item.application?.status.status === 'ready') {
      if (item.availability !== 'available') return
      this.#flows.complete(flow)
      this.set(item, 'ready', false)
      return
    }
    const canConfigure =
      flow.phase === 'failed' &&
      item.availability === 'available' &&
      item.application?.status.status === 'not_installed'
    // Rechecking the catalog can clear a resolved plugin error, but must never replay a saved operation.
    if (mode === 'recheck') {
      if (canConfigure) {
        this.#flows.update(flow, 'configuring')
        this.set(item, 'configuring', false)
      }
      return
    }
    if (mode === 'inline' && canConfigure) {
      // The installed app is now discoverable. Recheck details and restore its form without replaying a write.
      void this.run(item, false, 'inline')
      return
    }
    if (flow.phase === 'failed' || flow.phase === 'configuring') {
      this.set(item, flow.phase, false, flow.errorMessage)
    } else void this.run(item, false, mode)
  }

  start(item: SetupApplicationCatalogItem) {
    return this.run(item, true)
  }

  /** Installation stops at the inline form, even when defaults could initialize the app. */
  prepare(item: SetupApplicationCatalogItem) {
    return this.run(item, true, 'inline')
  }

  acceptStatus(item: SetupApplicationCatalogItem, status: PluginApplicationStatusSummary) {
    const flow = this.#flows.get(item.pluginName, item.appName)
    if (status.status === 'ready') {
      if (flow) this.#flows.complete(flow)
      this.set(item, 'ready', false)
      this.notifyApplicationChanged(item)
    } else if (status.status === 'initializing') {
      void this.run(item, false, 'inline')
    }
  }

  async restart() {
    this.#restart ??= this.runtime.confirmAndRestart().finally(() => {
      this.#restart = null
    })
    await this.#restart
  }

  private set(item: SetupApplicationCatalogItem, stage: ApplicationSetupStage, busy: boolean, error?: string) {
    this.progress.update((current) => ({ ...current, [item.id]: { stage, busy, error } }))
  }

  private async run(
    item: SetupApplicationCatalogItem,
    explicit: boolean,
    presentation: 'dialog' | 'inline' = 'dialog'
  ) {
    if (this.#running.has(item.id)) return
    const scope = this.#flows.scopeKey()
    const active = () => !this.#destroy.destroyed && scope !== null && this.#flows.scopeKey() === scope
    if (!active()) return
    this.#running.add(item.id)
    const existing = this.#flows.get(item.pluginName, item.appName)
    const resumingActivation = existing && ['activating', 'waiting_restart', 'restarting'].includes(existing.phase)
    const activationPending = item.availability !== 'available' || !!resumingActivation
    let flow: SetupApplicationFlow | null = existing
    let uncertain = existing?.phase === 'initializing'
    try {
      flow ??= this.#flows.begin(item.pluginName, item.appName)
      if (item.availability === 'unavailable') throw new Error(item.errorMessage ?? this.t('ApplicationUnavailable'))
      if (item.availability !== 'available' && (!resumingActivation || item.dependenciesMissing)) {
        this.set(item, 'installing', true)
        this.#flows.update(flow, 'installing')
        const result = await firstValueFrom(this.#api.ensurePlugin(item.pluginName, item.appName))
        if (!active()) return
        if (!result.success) throw new Error(this.t('ApplicationSetupFailed'))
        if (result.runtimeConvergence)
          this.runtime.trackPluginConvergence(
            result.runtimeConvergence,
            item.pluginName,
            result.runtimeRequirements ?? []
          )
        if (result.restartRequired) this.runtime.markRequired(item.pluginName, result.runtimeRequirements)
        this.#flows.update(flow, 'activating')
      }
      const detail = await this.waitForApplication(item, flow, active, explicit, activationPending)
      if (!active() || !detail) return
      if (detail.status.status === 'ready') return this.complete(item, flow)
      if (detail.status.status === 'initializing' && !(explicit && uncertain)) {
        await this.observeInitialization(item, flow, active)
        return
      }
      // A refresh after an uncertain write may observe failure/configuration; do not silently resubmit.
      if (uncertain && !explicit) throw new Error(detail.status.errorMessage ?? this.t('ApplicationSetupInterrupted'))
      if (presentation === 'inline') {
        this.#flows.update(flow, 'configuring')
        this.set(item, 'configuring', false)
        this.notifyApplicationChanged(item)
        return
      }
      const input = applicationSetupDefaults(detail, flow.operationId)
      if (!input) {
        this.#flows.update(flow, 'configuring')
        this.set(item, 'configuring', false)
        if (explicit) await this.configure(item, flow, active)
        return
      }
      this.#flows.update(flow, 'initializing')
      this.set(item, 'initializing', true)
      uncertain = true
      const status = await firstValueFrom(this.#applications.initialize(input))
      if (!active()) return
      uncertain = false
      if (status.status === 'ready') this.complete(item, flow)
      else if (status.status === 'initializing') await this.observeInitialization(item, flow, active)
      else throw new Error(status.errorMessage ?? this.t('ApplicationSetupFailed'))
    } catch (error) {
      if (active()) {
        const message = getErrorMessage(error)
        this.set(item, 'failed', false, message)
        if (flow) this.#flows.update(flow, uncertain ? 'initializing' : 'failed', message)
      }
    } finally {
      this.#running.delete(item.id)
    }
  }

  private async waitForApplication(
    item: SetupApplicationCatalogItem,
    flow: SetupApplicationFlow,
    active: () => boolean,
    prompt: boolean,
    activationPending: boolean
  ): Promise<PluginApplicationDetail | null> {
    let nextWaitingProbe = 0
    let restarting = flow.phase === 'restarting'
    while (active()) {
      const pending = this.runtime.pending()
      const convergence = this.runtime.convergence()
      const ownsPending = pending?.pluginNames.includes(item.pluginName)
      const ownsConvergence = convergence?.pluginNames.includes(item.pluginName)
      const expectsStartup = activationPending || !!ownsPending || !!ownsConvergence
      if ((ownsPending || ownsConvergence) && this.runtime.isApplyingInBackground()) restarting = true
      const waiting = this.runtime.requiresManualRestart() && (ownsPending || ownsConvergence)
      if (waiting) {
        if (flow.phase !== 'initializing') this.#flows.update(flow, 'waiting_restart')
        this.set(item, 'waiting_restart', true, ownsPending ? pending?.error : undefined)
        // Another administrator may activate the plugin while this actor cannot inspect runtime control.
        if (Date.now() >= nextWaitingProbe) {
          nextWaitingProbe = Date.now() + 15_000
          try {
            const detail = await this.readApplication(item)
            return active() ? detail : null
          } catch (error) {
            if (!this.isStartupUnavailable(error, expectsStartup)) throw error
          }
        }
        if (!active()) return null
        if (prompt && this.runtime.canRestart()) {
          prompt = false
          await this.restart()
        }
        await this.pause()
        continue
      }
      if (ownsPending && pending?.error) throw new Error(pending.error)
      const stage = restarting ? 'restarting' : 'activating'
      if (flow.phase !== 'initializing') this.#flows.update(flow, stage)
      this.set(item, stage, true)
      try {
        const detail = await this.readApplication(item)
        return active() ? detail : null
      } catch (error) {
        if (!this.isStartupUnavailable(error, expectsStartup)) throw error
        if (!active()) return null
        if (error instanceof TimeoutError || (error instanceof HttpErrorResponse && error.status !== 404)) {
          restarting = true
          if (flow.phase !== 'initializing') this.#flows.update(flow, 'restarting')
          this.set(item, 'restarting', true)
        }
      }
      // Readiness has no deadline: keep the same operation until the application is reachable or scope is left.
      await this.pause()
    }
    return null
  }

  private readApplication(item: SetupApplicationCatalogItem) {
    return firstValueFrom(
      this.#applications.getDetail(item.pluginName, item.appName, 'organization').pipe(timeout(10_000))
    )
  }

  private isStartupUnavailable(error: unknown, expectsStartup: boolean) {
    // The dev proxy reports a refused API connection as 500; only retry it during known plugin activation.
    return (
      error instanceof TimeoutError ||
      (error instanceof HttpErrorResponse &&
        ([0, 404, 502, 503, 504].includes(error.status) || (expectsStartup && error.status === 500)))
    )
  }

  private async observeInitialization(
    item: SetupApplicationCatalogItem,
    flow: SetupApplicationFlow,
    active: () => boolean
  ) {
    this.#flows.update(flow, 'initializing')
    this.set(item, 'initializing', true)
    const started = Date.now()
    while (active() && Date.now() - started < 5 * 60_000) {
      await this.pause()
      if (!active()) return
      try {
        const detail = await firstValueFrom(this.#applications.getDetail(item.pluginName, item.appName, 'organization'))
        if (!active()) return
        if (detail.status.status === 'ready') return this.complete(item, flow)
        if (detail.status.status !== 'initializing')
          throw new Error(detail.status.errorMessage ?? this.t('ApplicationSetupInterrupted'))
      } catch (error) {
        if (!(error instanceof HttpErrorResponse) || ![0, 502, 503, 504].includes(error.status)) throw error
      }
    }
    if (active()) throw new Error(this.t('ApplicationSetupInterrupted'))
  }

  async configure(
    item: SetupApplicationCatalogItem,
    flow = this.#flows.get(item.pluginName, item.appName),
    isActive?: () => boolean
  ) {
    if (this.#configuring.has(item.id)) return
    const scope = this.#flows.scopeKey()
    const active = isActive ?? (() => !this.#destroy.destroyed && scope !== null && this.#flows.scopeKey() === scope)
    this.#configuring.add(item.id)
    try {
      const { ApplicationSetupDialogComponent } =
        await import('@cloud/app/@shared/applications/app-setup-dialog.component')
      if (!active()) return
      const ref = this.#dialog.open<PluginApplicationStatusSummary>(ApplicationSetupDialogComponent, {
        data: { pluginName: item.pluginName, appName: item.appName, operationId: flow?.operationId },
        injector: this.#injector,
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        disableClose: true
      })
      this.#dialogs.add(ref)
      try {
        const status = await firstValueFrom(ref.closed)
        if (active() && status?.status === 'ready') {
          if (flow) this.complete(item, flow)
          else this.notifyApplicationChanged(item)
        } else if (active() && flow && status?.status === 'initializing') {
          await this.observeInitialization(item, flow, active)
        }
      } finally {
        this.#dialogs.delete(ref)
      }
    } catch (error) {
      if (active()) {
        const message = getErrorMessage(error)
        this.set(item, 'failed', false, message)
        if (flow) {
          const uncertain = this.#flows.get(item.pluginName, item.appName)?.phase === 'initializing'
          this.#flows.update(flow, uncertain ? 'initializing' : 'failed', message)
        }
      }
    } finally {
      this.#configuring.delete(item.id)
    }
  }

  private complete(item: SetupApplicationCatalogItem, flow: SetupApplicationFlow) {
    this.#flows.complete(flow)
    this.set(item, 'ready', false)
    this.notifyApplicationChanged(item)
  }

  private notifyApplicationChanged(item: SetupApplicationCatalogItem) {
    const key = JSON.stringify([item.pluginName, item.appName])
    this.applicationRevisions.update((revisions) => ({ ...revisions, [key]: (revisions[key] ?? 0) + 1 }))
    this.completedRevision.update((value) => value + 1)
  }

  private pause() {
    return new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer)
        this.#wake.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, 1500)
      this.#wake.add(wake)
    })
  }

  private t(key: string) {
    return this.#translate.instant(`XP.Onboarding.${key}`)
  }
}
