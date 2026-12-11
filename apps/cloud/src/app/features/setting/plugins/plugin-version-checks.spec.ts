import { signal } from '@angular/core'
import type { IPluginDescriptor, IPluginLatestVersionStatus } from '@xpert-ai/contracts'
import { PluginVersionChecks, pluginVersionCheckKey } from './plugin-version-checks'

const plugin: IPluginDescriptor = {
  name: '@test/plugin',
  scopeKey: 'system:global',
  organizationId: 'global',
  meta: { name: '@test/plugin', version: '0.4.0' },
  level: 'system',
  isGlobal: true,
  effectiveInCurrentScope: true,
  canUpdate: true
}
const latest: IPluginLatestVersionStatus = {
  name: plugin.name,
  scopeKey: plugin.scopeKey,
  organizationId: 'global',
  hasUpdate: true,
  latestVersion: '0.5.1',
  check: {
    status: 'success',
    checkedAt: '2026-11-05T10:00:00Z',
    lastSuccessfulCheckAt: '2026-11-05T10:00:00Z',
    latestVersion: '0.5.1'
  }
}

describe('PluginVersionChecks', () => {
  it('retains unchanged update actions and only checks a changed installation', async () => {
    const other = { ...plugin, name: '@test/other' }
    const plugins = signal<IPluginDescriptor[]>([])
    const fetchVersions = jest.fn(async (names: string[]) => names.map((name) => ({ ...latest, name })))
    const checks = new PluginVersionChecks(plugins, fetchVersions)
    checks.reconcile([plugin, other])
    await Promise.resolve()
    const otherCheck = checks.states()[pluginVersionCheckKey(other)]
    checks.reconcile([{ ...plugin, installedVersion: '0.5.0' }, other])
    expect(fetchVersions).toHaveBeenLastCalledWith([plugin.name], false)
    expect(plugins()[1].hasUpdate).toBe(true)
    expect(checks.states()[pluginVersionCheckKey(other)]).toBe(otherCheck)
    await Promise.resolve()
    checks.reconcile([{ ...plugin, installedVersion: '0.5.0' }, other])
    expect(fetchVersions).toHaveBeenCalledTimes(2)
  })

  it('ignores a late version response for an older installation but keeps its unchanged peers', async () => {
    const other = { ...plugin, name: '@test/other' }
    const plugins = signal<IPluginDescriptor[]>([])
    const pending: Array<(statuses: IPluginLatestVersionStatus[]) => void> = []
    const fetchVersions = jest.fn(() => new Promise<IPluginLatestVersionStatus[]>((resolve) => pending.push(resolve)))
    const checks = new PluginVersionChecks(plugins, fetchVersions)
    checks.reconcile([plugin, other])
    checks.reconcile([{ ...plugin, installedVersion: '0.5.1' }, other])
    pending[1]([{ ...latest, hasUpdate: false }])
    await Promise.resolve()
    pending[0]([latest, { ...latest, name: other.name }])
    await Promise.resolve()
    expect(plugins()[0].installedVersion).toBe('0.5.1')
    expect(plugins()[0].hasUpdate).toBe(false)
    expect(plugins()[1].hasUpdate).toBe(true)
    expect(checks.states()[pluginVersionCheckKey(other)].checking).toBe(false)
  })

  it('discards a response after a scope change even when the plugin has the same name', async () => {
    let resolveRequest!: (statuses: IPluginLatestVersionStatus[]) => void
    const fetchVersions = jest.fn(
      () =>
        new Promise<IPluginLatestVersionStatus[]>((resolve) => {
          resolveRequest = resolve
        })
    )
    const plugins = signal([plugin])
    const checks = new PluginVersionChecks(plugins, fetchVersions)
    const request = checks.load([plugin.name])
    checks.reset()
    plugins.set([{ ...plugin, scopeKey: 'tenant:other:global', currentVersion: '1.0.0' }])
    resolveRequest([latest])
    await request
    expect(checks.states()).toEqual({})
    expect(plugins()[0].hasUpdate).toBeUndefined()
    expect(plugins()[0].currentVersion).toBe('1.0.0')
  })

  it('forces a manual retry, preserves the last successful result and hides stale update actions on failure', async () => {
    const fetchVersions = jest
      .fn<Promise<IPluginLatestVersionStatus[]>, [string[], boolean]>()
      .mockResolvedValueOnce([latest])
      .mockRejectedValueOnce(new Error('network failure'))
    const plugins = signal([plugin])
    const checks = new PluginVersionChecks(plugins, fetchVersions)
    await checks.load([plugin.name])
    expect(plugins()[0].hasUpdate).toBe(true)
    await checks.check(plugins()[0])
    expect(fetchVersions).toHaveBeenLastCalledWith([plugin.name], true)
    expect(checks.states()[pluginVersionCheckKey(plugin)].result).toMatchObject({
      status: 'failed',
      latestVersion: '0.5.1',
      lastSuccessfulCheckAt: latest.check?.checkedAt
    })
    expect(plugins()[0].hasUpdate).toBe(false)
  })

  it('does not query archives or pending installs, or mix system and tenant instances with the same name', async () => {
    const tenant = { ...plugin, scopeKey: 'tenant:other:global', canUpdate: false }
    const archive: IPluginDescriptor = {
      ...plugin,
      name: '@test/archive',
      canUpdate: false,
      updateUnavailableReason: 'archive'
    }
    const pending: IPluginDescriptor = { ...plugin, name: '@test/pending', updateUnavailableReason: 'pending_restart' }
    const plugins = signal([plugin, tenant, archive, pending])
    const fetchVersions = jest.fn(async () => [latest])
    const checks = new PluginVersionChecks(plugins, fetchVersions)
    await checks.check(archive)
    await checks.check(pending)
    expect(fetchVersions).not.toHaveBeenCalled()
    await checks.load(plugins().map((item) => item.name))
    expect(fetchVersions).toHaveBeenCalledWith([plugin.name], false)
    expect(plugins()[0].hasUpdate).toBe(true)
    expect(plugins()[1].hasUpdate).toBeUndefined()
  })
})
