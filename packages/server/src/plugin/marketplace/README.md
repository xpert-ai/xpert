# Marketplace cache coordination

API replicas must run the same cache protocol version and connect to the same PostgreSQL database and Redis deployment. The plugin module uses the existing `RedisModule` configuration and `RedisLockService`; no new credentials or cache server configuration is needed.

## Responsibilities

- `plugin-marketplace.service.ts`: request scope, installed-state overlays, source management and response assembly. Tenant/organization-specific loaded metadata is never stored in the public npm or public-catalog caches.
- `plugin-marketplace-shared-cache.ts`: shared value storage, renewable leases, atomic owner-checked publication, negative caching, bounded cold-load waiting and Redis outage handling. Redis Cluster keys for a resource share a hash slot.
- `official-plugin-catalog.service.ts`: the global official raw catalog, asynchronous startup warm-up and scheduled/manual refreshes. `plugin_marketplace_snapshot` stores the last valid catalog independently of tenant source rows. A database revision fences claims and a refresh token fences publication after Redis lease loss.
- `plugin-marketplace-catalogs.ts`: private source snapshots, cheap cold indexing and background enrichment. PostgreSQL `xmin` checks fence both success and failure writes after source edits, deletion or another refresh claim.
- `plugin-marketplace-packages.ts` and `plugin-marketplace-registry.ts`: public npm metadata, bundle manifests, README and download counts; tenant-scoped platform catalog projections. Registry download updates compare the package and prior indexing timestamp and update only download fields.
- `plugin-marketplace-assets.ts`: publishes icon contents before returning their hashes. Asset keys include tenant, organization, source, plugin and target application. Requests recheck current catalog visibility before reading cached bytes. Historical hashes remain available for one day.

## Cache behavior

| Data                                         | Fresh lifetime                                              | Retention / retry                                                    |
| -------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| Persisted source catalog                     | `XPERT_PLUGIN_MARKETPLACE_CACHE_TTL_MS`, default 10 minutes | PostgreSQL retains the last successful snapshot                      |
| Shared source indexing result                | Same as source catalog                                      | Twice its fresh lifetime                                             |
| Official raw catalog (public and management) | Same as source catalog                                      | Last valid PostgreSQL snapshot retained without an age limit         |
| npm metadata, bundle, README, downloads      | 10 minutes                                                  | Successful values retained for 24 hours; null results for 60 seconds |
| Platform catalog                             | 10 minutes                                                  | 20 minutes; database records remain the fallback                     |
| Icons                                        | Immutable by content hash                                   | 24 hours after last publication                                      |

Refresh leases last 30 seconds and renew at one-third of their lifetime. Cold followers wait at most about 30 seconds; warm reads return their snapshot immediately while refresh work runs in the background. Failed refreshes retain existing values and back off for 60 seconds across replicas. Redis operations have a one-second deadline and a short local circuit breaker.

If Redis fails, persisted source catalogs and bounded local snapshots remain readable. A cold shared-cache miss does not fall through to uncoordinated upstream fetching. Cold public requests return 503 when no cached value is available. If an icon cannot be published, its image is included directly in the summary so the card remains usable.

The official source identity is the SHA-256 of its configured URL. Disabling the source prevents reads and refreshes; changing its URL selects a separate snapshot. Existing tenant-scoped builtin rows are neither consulted nor deleted. New official snapshots must be collected successfully once; private/legacy tenant snapshots are not promoted into public data.

The new entity must be included in the normal API schema-sync step before this code serves traffic. It is registered in `coreEntities` and the plugin module's TypeORM feature. This change does not execute a production migration or change runtime synchronization settings.

## Defaults & Trade-offs

- `pluginMarketplaceOptions` is parsed in `packages/config/src/plugin-marketplace-config.ts`. Existing `XPERT_PLUGIN_MARKETPLACE_URL`, `XPERT_PLUGIN_MARKETPLACE_CACHE_TTL_MS` (600000 ms), `XPERT_PLUGIN_MARKETPLACE_REQUEST_TIMEOUT_MS` (10000 ms), proxy URL and npm concurrency (6) settings retain their environment names. Consumers read effective `getConfig()` values. `XPERT_PLUGIN_MARKETPLACE_ENABLED` defaults to true; `XPERT_PLUGIN_MARKETPLACE_FAILURE_BACKOFF_MS` defaults to 60000 ms.
- Official refresh is scheduled every 600000 ms and warmed asynchronously at startup. Persisted deadlines prevent replicas and manual refreshes from extending a skipped tick by another full interval. A failed scheduled refresh with old data waits for the normal deadline. Manual refresh can run after the 60000 ms failure cooldown and joins an already-running owner's success or failure. If that owner published before the manual request read its starting revision but still holds Redis, the request retries acquisition after release and fetches a new catalog. Releasing the lock alone never makes the starting snapshot a successful manual refresh.
- The existing 30000 ms renewable Redis lease, 30000 ms cold/manual coordination wait and 100 ms polling interval remain. Acquisition retries share one deadline set before the first acquisition and retain the starting revision. Each retry follows a polling delay. Retries stop at that deadline and return 503 when no catalog or lease is available. A Redis operation already in flight may finish after the deadline. Once acquired, the upstream request uses its existing 10000 ms default timeout. Redis failure never permits an uncoordinated official fetch. Durable database reads continue, but a cold request without a valid database snapshot returns 503. Database availability remains required.
- Invalid payloads and a nonempty-to-empty catalog replacement retain the previous snapshot and mark failure. Structured `official_marketplace_refresh_failed` errors include source identity, reason and `invalid_catalog`, `empty_catalog` or `upstream_unavailable`. Scheduler/coordination errors use `official_marketplace_schedule_failed`. These are operator-visible logs, not a new external alert destination.
- Raw official data remains sparse so missing fields can receive optional npm metadata while explicit source values, including empty/null values, remain authoritative. Optional enrichment is keyed by the exact raw catalog content and cannot revive deleted entries. Installed/tenant metadata is applied afterward only to management responses; public responses retain their field whitelist.
- The separate `GET /plugin/marketplace/:name` detail/installation content adapter retains its existing per-plugin bundle hydration. It may fill empty display metadata there; it never writes those values into the shared official snapshot. Changing that adapter's installation metadata behavior is outside this cache repair.
- The public UI keeps the failure state visible and retries only network status 0 or HTTP 503 after 60000 ms, at most twice. Scope changes, destruction and successful snapshots cancel pending retries. The explicit retry button resets that local budget; 401/403/404 are never retried automatically.

## Tests

Ordinary unit tests run without external services. The integration suite requires explicitly supplied `MARKETPLACE_TEST_REDIS_URL` and `MARKETPLACE_TEST_POSTGRES_URL`. It uses two independent Redis clients and PostgreSQL connections, creates an isolated temporary schema, and removes that schema afterward. Use disposable test services, not application production connections.

```sh
corepack pnpm exec jest --config packages/server/jest.config.ts --runInBand --runTestsByPath \
  packages/server/src/plugin/marketplace/plugin-marketplace-shared.integration.spec.ts
```

Coverage includes cold-load coalescing, replica restart, shared negative cache, stale reads, lease renewal/takeover, rejection of obsolete claims/publications, Redis loss after more than 24 hours, package cache sharing, scoped icon lookup, source edits/deletion, shared official reads, empty/invalid catalog protection, manual cooldown and concurrent refresh completion.
