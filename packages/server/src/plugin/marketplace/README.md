# Marketplace cache coordination

API replicas must run the same cache protocol version and connect to the same PostgreSQL database and Redis deployment. The plugin module uses the existing `RedisModule` configuration and `RedisLockService`; no new credentials or cache server configuration is needed.

## Responsibilities

- `plugin-marketplace.service.ts`: request scope, installed-state overlays, source management and response assembly. Tenant/organization-specific loaded metadata is never stored in the public npm or public-catalog caches.
- `plugin-marketplace-shared-cache.ts`: shared value storage, renewable leases, atomic owner-checked publication, negative caching, bounded cold-load waiting and Redis outage handling. Redis Cluster keys for a resource share a hash slot.
- `plugin-marketplace-catalogs.ts`: persistent source snapshots, cheap cold indexing, background enrichment and public-catalog sharing. PostgreSQL `xmin` checks fence both success and failure writes after source edits, deletion or another refresh claim.
- `plugin-marketplace-public-snapshots.ts`: the public field projection and PostgreSQL fallback for the public catalog. The public route never consults or populates tenant source rows.
- `plugin-marketplace-packages.ts` and `plugin-marketplace-registry.ts`: public npm metadata, bundle manifests, README and download counts; tenant-scoped platform catalog projections. Registry download updates compare the package and prior indexing timestamp and update only download fields.
- `plugin-marketplace-assets.ts`: publishes icon contents before returning their hashes. Asset keys include tenant, organization, source, plugin and target application. Requests recheck current catalog visibility before reading cached bytes. Historical hashes remain available for one day.

## Explore application directory

`GET /plugin/marketplace/applications/catalog` projects the visible Xpert catalog into organization-compatible applications. It omits screenshots and configuration payloads. Explore merges the response with `GET /plugin-applications/catalog/cards` by package and application name. Installed cards remain available when a registry is offline.

`POST /plugin/marketplace/applications/ensure-plugin` takes the package and application names. It rechecks the visible contribution and plugin level, then uses the shared installer to resolve and activate dependencies. Both marketplace routes require an organization, application installation permission and plugin management access. Application initialization remains a separate action. This directory does not expand the onboarding recommendations.

## Cache behavior

| Data                                    | Fresh lifetime                                              | Retention / retry                                                    |
| --------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| Persisted source catalog                | `XPERT_PLUGIN_MARKETPLACE_CACHE_TTL_MS`, default 10 minutes | PostgreSQL retains the last successful snapshot                      |
| Shared source indexing result           | Same as source catalog                                      | Twice its fresh lifetime                                             |
| Public catalog                          | Same as source catalog                                      | Successful values have no age expiry; null results last 60 seconds   |
| npm metadata, bundle, README, downloads | 10 minutes                                                  | Successful values retained for 24 hours; null results for 60 seconds |
| Platform catalog                        | 10 minutes                                                  | 20 minutes; database records remain the fallback                     |
| Icons                                   | Immutable by content hash                                   | 24 hours after last publication                                      |

Refresh leases last 30 seconds and renew at one-third of their lifetime. Cold followers wait at most about 30 seconds; warm reads return their snapshot immediately while refresh work runs in the background. Failed refreshes retain existing values and back off for 60 seconds across replicas. Redis operations have a one-second deadline and a short local circuit breaker.

If Redis fails, persisted source catalogs and bounded local snapshots remain readable. Management requests still require a Redis lease for upstream work. If an icon cannot be published, its image is included directly in the summary so the card remains usable.

Builtin source creation uses a deterministic UUID derived from tenant and registry URL, with `INSERT ... ON CONFLICT DO NOTHING`. Existing source rows retain their IDs and data. This needs no schema migration and prevents duplicate first-creation rows among replicas using this implementation. Existing duplicate legacy rows are not deleted automatically.

### Public catalog recovery

Run the normal API schema sync before rollout. Migration `core.plugin-marketplace.20261218010000-public-catalog-snapshot` creates `plugin_marketplace_public_snapshot`. Each row holds a SHA-256 key over the same JSON pair as Redis (`["public-catalog", configured URL]`), public catalog JSON and the fetch start time. Changing `XPERT_PLUGIN_MARKETPLACE_URL` selects a different row. Snapshots have no age limit. The next successful public fetch populates the table, including for installations with warm Redis data. No startup job or tenant data import is needed.

`GET /api/plugin/marketplace/public` reads Redis first. Valid hits skip database reads. On a miss, the API restores a non-empty PostgreSQL snapshot without extending its original freshness window. The Redis write has no expiry, preserves the failure marker and only replaces an absent or unchanged invalid value. A stale response returns immediately while the normal refresh lease and 60-second backoff coordinate retries.

When Redis is unreachable, a fresh local copy skips PostgreSQL. A stale local copy also returns immediately while a background read checks for a newer database snapshot. The later freshness deadline wins and ties keep the local copy. Without a local copy, the API reads PostgreSQL and remembers the original fetch time, so a subsequent database failure still leaves a usable result. Upstream refresh of stale data waits for Redis to recover. Only a cold miss fetches in the foreground. Concurrent cold loads and the 60-second failure backoff are local to each replica during a Redis outage.

The public index must be non-empty. Each explicit `total` must equal both the raw array length and the number of valid entries. A bad count, an empty index or a malformed refresh leaves existing snapshots intact. With no usable snapshot and no declared count, a mixed index can serve its valid entries once with a warning. This subset never enters Redis, PostgreSQL or the local cache. A cold request without a usable result returns 503. Public target metadata uses sorted application keys so that JSONB key ordering cannot change merged contributions or trial shortcuts.

With Redis available, an atomic lease check publishes the result before the database transaction starts. The transaction rejects older fetch timestamps and rechecks ownership after the upsert while it still holds the row lock. Losing the lease rolls back the write, even when the successor used the same millisecond. A current publisher may replace an equal timestamp. Without Redis, only strictly later timestamps can replace an existing row.

Each database read or write has a 1,500 ms caller deadline including pool wait. PostgreSQL cancels blocked statements after 1,000 ms using a transaction-local timeout. A late checkout skips snapshot SQL and rolls back. A read failure, including a missing table, counts as a miss. A write failure leaves an authorized Redis publication and successful response intact. Warnings omit the URL, payload and database error. Redis and PostgreSQL do not share a transaction, so a missed write is repaired on a future successful refresh.

## Tests

Ordinary unit tests run without external services. The integration suites require explicitly supplied `MARKETPLACE_TEST_REDIS_URL` and `MARKETPLACE_TEST_POSTGRES_URL`. They use independent Redis clients and PostgreSQL connections and remove their temporary schemas afterward. Use disposable test services. By default the recovery test evicts its own key. Set `MARKETPLACE_TEST_ALLOW_FLUSHDB=1` only on a dedicated Redis instance to clear the entire selected database during that test.

```sh
corepack pnpm exec jest --config packages/server/jest.config.ts --runInBand --runTestsByPath \
  packages/server/src/plugin/marketplace/plugin-marketplace-shared.integration.spec.ts \
  packages/server/src/plugin/marketplace/plugin-marketplace-public.integration.spec.ts
```

Coverage includes cold-load coalescing, replica restart, shared negative cache, stale reads, lease renewal/takeover, rejection of obsolete publications, Redis outage fallback, package cache sharing, scoped icon lookup, concurrent builtin creation, source edits/deletion during refresh, and public-catalog sharing.
