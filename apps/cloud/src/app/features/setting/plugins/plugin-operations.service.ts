import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core'
import { getErrorMessage, injectUser } from '@cloud/app/@core'
import { injectActiveScope, injectPluginAPI } from '@cloud/app/@core/state'
import { TranslateService } from '@ngx-translate/core'
import type { IPluginDescriptor, IPluginInstallResult, IPluginUninstallResult } from '@xpert-ai/contracts'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { injectConfirmDelete } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'

type OperationKind = 'update' | 'refresh' | 'uninstall'
type OperationResult = IPluginInstallResult | IPluginUninstallResult
export interface PluginOperationStatus {
  kind: OperationKind
  phase: 'confirming' | 'running' | 'applying' | 'restart_required' | 'succeeded' | 'failed'
  error?: string
}
interface Operation extends PluginOperationStatus {
  token: symbol
  key: string
  context: string
  plugin: IPluginDescriptor
  result?: OperationResult
  tracked?: boolean
}

@Injectable()
export class PluginOperationsService {
  private readonly api = injectPluginAPI()
  private readonly runtime = inject(PluginRuntimeRestartService)
  private readonly user = injectUser()
  private readonly scope = injectActiveScope()
  private readonly translate = inject(TranslateService)
  private readonly confirmDelete = injectConfirmDelete()
  private readonly operations = signal(new Map<string, Operation>())
  private destroyed = false
  private readonly context = computed(() => {
    const user = this.user()
    const scope = this.scope()
    return JSON.stringify([
      user?.id,
      user?.tenantId ?? user?.tenant?.id,
      scope.level,
      scope.level === RequestScopeLevel.ORGANIZATION ? scope.organizationId : null
    ])
  })
  readonly installedRevision = signal(0)
  readonly activatedRevision = signal(0)

  constructor() {
    effect(() => {
      const context = this.context()
      this.runtime.completedGeneration()
      this.runtime.completedRequirements()
      untracked(() => {
        for (const operation of this.operations().values()) {
          if (operation.context !== context || !operation.result) continue
          if (!operation.tracked) this.track(operation)
          if (operation.phase !== 'succeeded' && this.state(operation.plugin)?.phase === 'succeeded') {
            this.save({ ...this.operations().get(operation.key)!, phase: 'succeeded' })
          }
        }
      })
    })
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true
    })
  }

  private key(plugin: IPluginDescriptor) {
    return JSON.stringify([this.context(), plugin.scopeKey ?? plugin.organizationId, plugin.packageName ?? plugin.name])
  }

  state(plugin: IPluginDescriptor): PluginOperationStatus | undefined {
    const operation = this.operations().get(this.key(plugin))
    const result = operation?.result
    if (!operation || !result || operation.phase === 'succeeded') return operation
    const generation = result.runtimeConvergence?.generation
    const requirements = result.runtimeRequirements ?? []
    if (generation && generation <= this.runtime.completedGeneration()) return { ...operation, phase: 'succeeded' }
    if (
      !generation &&
      requirements.length &&
      requirements.every((item) =>
        this.runtime
          .completedRequirements()
          .some(
            (done) =>
              done.scopeKey === item.scopeKey &&
              done.pluginName === item.pluginName &&
              done.state === item.state &&
              done.version === item.version &&
              done.runtimeRevision === item.runtimeRevision
          )
      )
    )
      return { ...operation, phase: 'succeeded' }
    const pending = this.runtime.pending()
    const belongsToPending = pending?.runtimeRequirements?.some((item) =>
      requirements.some(
        (requirement) => requirement.scopeKey === item.scopeKey && requirement.pluginName === item.pluginName
      )
    )
    if (belongsToPending) {
      if (pending.error) return { ...operation, phase: 'failed', error: pending.error }
      return {
        ...operation,
        phase: pending.restartId || (pending.generation && !pending.awaitingRestart) ? 'applying' : 'restart_required'
      }
    }
    if (generation && this.runtime.convergence()?.awaitingRestart) return { ...operation, phase: 'restart_required' }
    return operation
  }

  busy(plugin: IPluginDescriptor) {
    const phase = this.state(plugin)?.phase
    return !!phase && phase !== 'succeeded' && phase !== 'failed'
  }

  update(plugin: IPluginDescriptor) {
    if (!plugin.canUpdate || !plugin.hasUpdate) return Promise.resolve()
    return this.run(plugin, 'update', () => firstValueFrom(this.api.update(plugin.name)))
  }

  refresh(plugin: IPluginDescriptor) {
    if (!plugin.canRefresh) return Promise.resolve()
    return this.run(plugin, 'refresh', () => firstValueFrom(this.api.refresh(plugin.name)))
  }

  uninstall(plugin: IPluginDescriptor) {
    if (!plugin.canUninstall) return Promise.resolve()
    return this.run(plugin, 'uninstall', async (operation) => {
      const confirmed = await firstValueFrom(
        this.confirmDelete({
          title: this.translate.instant('XP.Plugin.Uninstall_Title'),
          information: this.translate.instant('XP.Plugin.Uninstall_Message', {
            Default: `Are you sure you want to uninstall plugin "${plugin.meta?.displayName || plugin.name}"?`
          })
        }),
        { defaultValue: undefined }
      )
      // Confirmation must not send a request with a newly selected organization/account.
      if (!confirmed || !this.isCurrent(operation)) return undefined
      this.save({ ...operation, phase: 'running' })
      return firstValueFrom(this.api.uninstall([plugin.name], plugin.organizationId, plugin.scopeKey))
    })
  }

  private async run(
    plugin: IPluginDescriptor,
    kind: OperationKind,
    execute: (operation: Operation) => Promise<OperationResult | undefined>
  ) {
    if (this.destroyed || this.busy(plugin)) return
    const operation: Operation = {
      key: this.key(plugin),
      context: this.context(),
      token: Symbol(),
      plugin,
      kind,
      phase: kind === 'uninstall' ? 'confirming' : 'running'
    }
    this.save(operation)
    try {
      const result = await execute(operation)
      if (!this.owns(operation)) return
      if (!result) {
        this.operations.update((entries) => {
          const next = new Map(entries)
          next.delete(operation.key)
          return next
        })
        return
      }
      const completed: Operation = {
        ...operation,
        result,
        phase: result.runtimeConvergence ? 'applying' : result.restartRequired ? 'restart_required' : 'succeeded'
      }
      this.save(completed)
      if (this.isCurrent(completed)) this.track(completed)
    } catch (error) {
      if (this.owns(operation)) this.save({ ...operation, phase: 'failed', error: getErrorMessage(error) })
    }
  }

  private track(operation: Operation) {
    const result = operation.result
    if (!result || !this.isCurrent(operation)) return
    this.save({ ...operation, tracked: true })
    if (result.runtimeConvergence) {
      this.runtime.trackPluginConvergence(
        result.runtimeConvergence,
        operation.plugin.name,
        result.runtimeRequirements ?? []
      )
    } else if (result.restartRequired) {
      this.runtime.markRequired(operation.plugin.name, result.runtimeRequirements ?? [])
      void this.runtime.prompt()
    } else {
      this.activatedRevision.update((revision) => revision + 1)
    }
    this.installedRevision.update((revision) => revision + 1)
  }

  private owns(operation: Operation) {
    return !this.destroyed && this.operations().get(operation.key)?.token === operation.token
  }

  private isCurrent(operation: Operation) {
    return this.owns(operation) && operation.context === this.context()
  }

  private save(operation: Operation) {
    this.operations.update((entries) => new Map(entries).set(operation.key, operation))
  }
}
