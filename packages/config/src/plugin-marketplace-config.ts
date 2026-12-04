import type { IPluginConfig } from '@xpert-ai/server-common'

export const DEFAULT_PLUGIN_MARKETPLACE_OPTIONS: NonNullable<IPluginConfig['pluginMarketplaceOptions']> = {
  url: 'https://xpert-ai.github.io/xpert-plugin-registry/plugins/index.json',
  enabled: true,
  refreshIntervalMs: 600_000,
  requestTimeoutMs: 10_000,
  failureBackoffMs: 60_000,
  npmDownloadsConcurrency: 6
}

export function readPluginMarketplaceConfig(environment: NodeJS.ProcessEnv) {
  const positive = (value: string | undefined, fallback: number) => {
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
  }
  return {
    ...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS,
    url: environment.XPERT_PLUGIN_MARKETPLACE_URL?.trim() || DEFAULT_PLUGIN_MARKETPLACE_OPTIONS.url,
    enabled: environment.XPERT_PLUGIN_MARKETPLACE_ENABLED?.trim().toLowerCase() !== 'false',
    refreshIntervalMs: positive(environment.XPERT_PLUGIN_MARKETPLACE_CACHE_TTL_MS, 600_000),
    requestTimeoutMs: positive(environment.XPERT_PLUGIN_MARKETPLACE_REQUEST_TIMEOUT_MS, 10_000),
    failureBackoffMs: positive(environment.XPERT_PLUGIN_MARKETPLACE_FAILURE_BACKOFF_MS, 60_000),
    proxyUrl: environment.XPERT_PLUGIN_MARKETPLACE_PROXY_URL?.trim() || undefined,
    npmDownloadsConcurrency: positive(environment.XPERT_PLUGIN_NPM_DOWNLOADS_CONCURRENCY, 6)
  }
}
