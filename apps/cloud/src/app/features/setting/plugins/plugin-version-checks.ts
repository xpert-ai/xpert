import { signal, type WritableSignal } from '@angular/core'
import type { IPluginDescriptor, IPluginLatestVersionStatus, PluginVersionCheckResult } from '@xpert-ai/contracts'

export function pluginVersionCheckKey(plugin: Pick<IPluginDescriptor, 'scopeKey' | 'organizationId' | 'name'>) {
  return `${plugin.scopeKey ?? plugin.organizationId ?? ''}:${plugin.name}`
}

/** Keep unchanged checks across list refreshes; invalidate responses when their installation changes. */
export class PluginVersionChecks<T extends IPluginDescriptor> {
  readonly states = signal<Record<string, { checking: boolean; result?: PluginVersionCheckResult }>>({})
  private revision = 0
  private readonly requests = new Map<string, symbol>()

  constructor(
    private readonly plugins: WritableSignal<T[]>,
    private readonly fetchVersions: (names: string[], forceRefresh: boolean) => Promise<IPluginLatestVersionStatus[]>
  ) {}

  reset() {
    this.revision += 1
    this.requests.clear()
    this.states.set({})
  }

  reconcile(incoming: T[]) {
    const previous = new Map(this.plugins().map((plugin) => [pluginVersionCheckKey(plugin), plugin]))
    const retained = new Set<string>()
    const changed: string[] = []
    const plugins = incoming.map((plugin) => {
      const key = pluginVersionCheckKey(plugin)
      const old = previous.get(key)
      if (old && versionCheckInput(old) === versionCheckInput(plugin)) {
        retained.add(key)
        return { ...plugin, latestVersion: old.latestVersion, hasUpdate: old.hasUpdate }
      }
      changed.push(plugin.name)
      return { ...plugin, latestVersion: undefined, hasUpdate: false }
    })
    for (const key of this.requests.keys()) {
      if (!retained.has(key)) this.requests.delete(key)
    }
    this.states.update((states) => Object.fromEntries(Object.entries(states).filter(([key]) => retained.has(key))))
    this.plugins.set(plugins)
    if (changed.length) void this.load(changed)
  }

  async check(plugin: T) {
    if (!plugin.canUpdate || plugin.updateUnavailableReason || this.states()[pluginVersionCheckKey(plugin)]?.checking) {
      return
    }
    await this.load([plugin.name], true)
  }

  async load(names: string[], forceRefresh = false) {
    const revision = this.revision
    const targets = this.plugins().filter(
      (plugin) => names.includes(plugin.name) && plugin.canUpdate && !plugin.updateUnavailableReason
    )
    if (!targets.length) return
    const targetKeys = new Set(targets.map(pluginVersionCheckKey))
    const token = Symbol()
    const inputs = new Map(targets.map((plugin) => [pluginVersionCheckKey(plugin), versionCheckInput(plugin)]))
    for (const key of targetKeys) this.requests.set(key, token)
    const currentKeys = () =>
      new Set(
        this.plugins()
          .filter((plugin) => {
            const key = pluginVersionCheckKey(plugin)
            return this.requests.get(key) === token && inputs.get(key) === versionCheckInput(plugin)
          })
          .map(pluginVersionCheckKey)
      )
    this.states.update((checks) => ({
      ...checks,
      ...Object.fromEntries([...targetKeys].map((key) => [key, { ...checks[key], checking: true }]))
    }))
    this.plugins.update((plugins) =>
      plugins.map((plugin) =>
        targetKeys.has(pluginVersionCheckKey(plugin)) ? { ...plugin, hasUpdate: false } : plugin
      )
    )
    try {
      const statuses = await this.fetchVersions([...new Set(targets.map((plugin) => plugin.name))], forceRefresh)
      if (revision !== this.revision) return
      const keys = currentKeys()
      const byKey = new Map(statuses.map((status) => [pluginVersionCheckKey(status), status]))
      this.states.update((checks) => ({
        ...checks,
        ...Object.fromEntries(
          [...keys].map((key) => [
            key,
            { checking: false, result: byKey.get(key)?.check ?? failedCheck(checks[key]?.result) }
          ])
        )
      }))
      this.plugins.update((plugins) =>
        plugins.map((plugin) => {
          const key = pluginVersionCheckKey(plugin)
          const status = keys.has(key) ? byKey.get(key) : undefined
          return status
            ? {
                ...plugin,
                latestVersion: status.latestVersion,
                hasUpdate: status.check?.status === 'success' && status.hasUpdate
              }
            : plugin
        })
      )
    } catch {
      if (revision !== this.revision) return
      const keys = currentKeys()
      this.states.update((checks) => ({
        ...checks,
        ...Object.fromEntries(
          [...keys].map((key) => [key, { checking: false, result: failedCheck(checks[key]?.result) }])
        )
      }))
    }
  }
}

function versionCheckInput(plugin: IPluginDescriptor) {
  return JSON.stringify([
    plugin.packageName,
    plugin.source,
    plugin.installedVersion,
    plugin.currentVersion,
    plugin.meta?.version,
    plugin.canUpdate,
    plugin.updateUnavailableReason
  ])
}

function failedCheck(previous?: PluginVersionCheckResult): PluginVersionCheckResult {
  return {
    status: 'failed',
    errorCode: 'REGISTRY_UNAVAILABLE',
    checkedAt: new Date().toISOString(),
    latestVersion: previous?.latestVersion,
    lastSuccessfulCheckAt: previous?.lastSuccessfulCheckAt
  }
}
