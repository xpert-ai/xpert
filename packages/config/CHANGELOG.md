# @xpert-ai/server-config

## 3.45.0

## 3.44.5

## 3.44.4

## 3.44.3

## 3.44.2

## 3.44.1

## 3.44.0

## 3.43.1

## 3.43.0

## 3.42.0

## 3.41.0

### Patch Changes

- b2e3503: Default account storage quotas to observation mode (`XPERT_STORAGE_QUOTA_MODE=observe`); retain explicit `enforce` mode, authorization, run concurrency admission, and temporary-space limits.

  On compatible NsJail runners, execute generated file helpers without a whole-workspace quota snapshot in observe mode. Coordinate mutations with the host file API through a filesystem lease, publish file contents atomically, and retain the original jail identity for uploads. Read-only helpers do not take the mutation lease. Arbitrary shell commands retain the bounded transaction and coordinate with file helpers; older runners retain their existing path. Mutating helpers enforce a 32 MiB per-file safety ceiling independently of account storage, and failed creates no longer fall back to replacing uploads.

  Roll out the API/SDK and NsJail runner together to enable the independent file channel. This does not remove the legacy shell transaction's limits or make unsynchronized external filesystem writers transactional.

## 3.40.0

## 3.39.0

## 3.38.1

## 3.38.0

## 3.37.2

## 3.37.1

## 3.37.0

## 3.36.0

## 3.35.0

## 3.34.0

## 3.33.1

## 3.33.0

## 3.32.0

## 3.31.0

### Patch Changes

- 8643de1: Enable System Integration and Agent Marketplace by default for newly initialized tenants in development and production. Honor explicit `FEATURE_INTEGRATION=false` and `FEATURE_XPERT_MARKETPLACE=false` overrides, while preserving existing tenant and organization feature selections.

## 3.30.2

## 3.30.1

## 3.30.0

## 3.29.1

## 3.29.0

### Patch Changes

- 78cd9c0: Add revocable, expiring conversation text snapshots with organization membership checks, opt-in public links, a full-width Cloud viewer using ChatKit's read-only message list, preview validation, and bearer-token log protection. Project and group conversations cannot be exported. The shared renderer receives only authorized text and theme data, without live conversation credentials.

  Add a personal shared-links settings dialog with search, pagination, owner-only snapshot previews, and confirmed single/bulk revocation. Management excludes delegated Assistant credentials and preserves conversations and shares created after the reviewed cutoff.

  Persist conversation exports through existing Artifact containers, immutable ArtifactVersions and revocable ArtifactLinks. Reopening and copying reuse the stored URL. Enforce conversation source availability and export restrictions on shared Artifact content entrypoints, including raw URLs. No separate ConversationShare entity or token-recovery migration is introduced.

  Keep conversation rules in conversation-sharing as a built-in Artifact type plugin with Artifact-owned share queries. The conversation feature module registers its type and host view directly, without a separate built-in plugin aggregation module. Register through the SDK type protocol, persist the installation binding, and reject unavailable types without fallback. The former host-only source-policy interface is removed.

  Use the existing CLIENT_BASE_URL for share and management URLs, exposed through the shared clientBaseUrl bootstrap setting. Conversation sharing requires no feature-specific deployment configuration. Public sharing is available by default but still requires explicit owner confirmation; the default audience remains organization-only with a seven-day expiry.

## 3.28.0

### Patch Changes

- 47c4d17: Bind Sandbox jobs and host callbacks to durable execution generations. Redeliver original-target control, retain capacity until runtime and attached work actually settle, prevent implicit replay, and support explicit retries of settled generations. Add provider evidence and conservative legacy migration.
- a520041: Run registry plugin installation asynchronously with bounded execution and process-group cleanup. Serialize shared-store mutations across API replicas, validate legacy installations, publish complete artifacts and manifests atomically, and propagate staging failures before runtime activation. Keep admission deadlines and restart capacity checks intact; verify slow installations overlapping rolling restarts through readiness-aware ingress.

## 3.27.0

## 3.26.2

## 3.26.1

## 3.26.0

### Patch Changes

- 54778dc: Extend the existing schema-sync deployment job with TypeORM SQL migrations. Ordinary tables still synchronize from entities; explicitly SQL-managed tables are excluded. Package module-local SQL and checks, preserve migration checksums, support verified baseline adoption, and serialize host/plugin DDL using a shared PostgreSQL lock.

  Disable API startup DDL in development as well as production. Share installed plugin mounts with Compose migration jobs and fail on incomplete plugin registration. Preserve legitimate undispatched ModelExecution calls during baseline adoption, with regression coverage for independently reconstructed legacy databases.

## 3.25.0

### Minor Changes

- 3e0460d: Align the core platform packages on a shared release line. API, Cloud, Contracts, SDK and server foundations move together to the next minor version.

## 3.10.0

### Minor Changes

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

## 3.9.0
