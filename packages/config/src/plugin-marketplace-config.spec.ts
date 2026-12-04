import { DEFAULT_PLUGIN_MARKETPLACE_OPTIONS, readPluginMarketplaceConfig } from './plugin-marketplace-config'

describe('plugin marketplace configuration boundary', () => {
  it('defines ten-minute freshness, ten-second timeout and one-minute failure backoff', () => {
    expect(readPluginMarketplaceConfig({})).toEqual({ ...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS, proxyUrl: undefined })
  })

  it('maps existing environment names and new enable/backoff controls', () => {
    expect(
      readPluginMarketplaceConfig({
        XPERT_PLUGIN_MARKETPLACE_URL: ' https://example.test/index.json ',
        XPERT_PLUGIN_MARKETPLACE_ENABLED: 'false',
        XPERT_PLUGIN_MARKETPLACE_CACHE_TTL_MS: '120000',
        XPERT_PLUGIN_MARKETPLACE_REQUEST_TIMEOUT_MS: '5000',
        XPERT_PLUGIN_MARKETPLACE_FAILURE_BACKOFF_MS: '30000',
        XPERT_PLUGIN_MARKETPLACE_PROXY_URL: ' http://localhost:7890 ',
        XPERT_PLUGIN_NPM_DOWNLOADS_CONCURRENCY: '3'
      })
    ).toEqual({
      url: 'https://example.test/index.json',
      enabled: false,
      refreshIntervalMs: 120000,
      requestTimeoutMs: 5000,
      failureBackoffMs: 30000,
      proxyUrl: 'http://localhost:7890',
      npmDownloadsConcurrency: 3
    })
  })

  it.each(['0', '-1', 'invalid', '1.2', 'Infinity'])('ignores invalid numeric settings %s', (value) => {
    expect(
      readPluginMarketplaceConfig({
        XPERT_PLUGIN_MARKETPLACE_CACHE_TTL_MS: value,
        XPERT_PLUGIN_MARKETPLACE_REQUEST_TIMEOUT_MS: value,
        XPERT_PLUGIN_MARKETPLACE_FAILURE_BACKOFF_MS: value,
        XPERT_PLUGIN_NPM_DOWNLOADS_CONCURRENCY: value
      })
    ).toEqual({ ...DEFAULT_PLUGIN_MARKETPLACE_OPTIONS, proxyUrl: undefined })
  })
})
