# @xpert-ai/plugin-sdk

## 3.45.0

### Patch Changes

- eb7cb66: Share the Explore catalog directories between Cloud and Desktop through organization-scoped remote components. Keep the catalog panels in the remote component package and preserve their instances while switching tabs.
- Updated dependencies [241b4bd]
- Updated dependencies [eb7cb66]
  - @xpert-ai/contracts@3.45.0

## 3.44.5

### Patch Changes

- Updated dependencies [f1f8c7a]
- Updated dependencies [b1ccfee]
  - @xpert-ai/contracts@3.44.5

## 3.44.4

### Patch Changes

- Updated dependencies [ce12b68]
- Updated dependencies [e70ee1f]
  - @xpert-ai/contracts@3.44.4

## 3.44.3

### Patch Changes

- Updated dependencies [90b8118]
  - @xpert-ai/contracts@3.44.3

## 3.44.2

### Patch Changes

- Updated dependencies [b8223da]
  - @xpert-ai/contracts@3.44.2

## 3.44.1

### Patch Changes

- 9865f01: Declare application system integrations, configure knowledgebase parsers during setup, and add workspace permissions, member lookup, and `workspaces` volume catalog support to plugin runtime capabilities.
- Updated dependencies [84c4161]
- Updated dependencies [9865f01]
  - @xpert-ai/contracts@3.44.1

## 3.44.0

### Minor Changes

- 22505da: Support fixed, read-only project snapshots and conditional replacement of Artifact shares. Project managers control publication and revocation while visitors can only view the released PNG.
- bfe33bc: Add a dedicated ResourceCard Action Gateway and plugin handler registry. Resolve persisted personal and group cards before executing declarations, protect human review confirmation with single-use grants, and persist encrypted, idempotent receipts. Remove the group-specific card routes. Widget actions and Workbench view actions keep separate boundaries.

  Roll out the matching ChatKit types, UI and client SDK together. Run the schema gate before enabling the API. Deploy action providers only after the new host is active.

### Patch Changes

- Updated dependencies [edd5e08]
- Updated dependencies [bfe33bc]
  - @xpert-ai/contracts@3.44.0

## 3.43.1

### Patch Changes

- 3693b29: Let capability providers supply localized examples, usage notes and related capabilities. Browse these by purpose in Assistant settings without changing the draft.
- 2d92230: Expose the shared `ConnectorActionsApi` (`platform.connector.actions`) capability with `listActions`, `invoke`, and `forAssistant` so application plugins can invoke authorized shared connector actions without receiving plaintext credentials. Add provider-agnostic action error classification, binding identity checks, application-level shared connector setup, and shared connector credential form helpers.
- Updated dependencies [3693b29]
- Updated dependencies [5088357]
- Updated dependencies [2d92230]
  - @xpert-ai/contracts@3.43.1

## 3.43.0

### Minor Changes

- 3556a2f: Expose optional owner-authorized analytics definition sharing through the existing authoring capability. Validate exact references and atomically update a bounded batch of organization visibility grants with revision checks, preserving immutable versions and upstream permissions.
- e82a6fa: Distinguish a definitive pre-launch rejection from an unknown process result. Preserve generation-bound cancellation evidence, seal unstarted process identities against replay, and retain ordinary managed-service restart behavior.
- 33d8f2c: Define explicit service and process startup modes for sandbox managed-service adapters. Keep service readiness as the default, and separate observable process termination from private file attachments. Process mode excludes port and log readiness conditions and requires a compatible host and Runner implementation.
- b6a7e1e: Add optional passive admission inspection for invocations without a startup receipt. Authorize the original target and resolve the pinned provider; inspect only when no handle or reported outcome exists and the startup lease is absent or expired. The inspection context exposes identity and capability availability without launch or checkpoint authority.

  Accept only invocation-bound provider evidence of failed or cancelled admission, including the original attempt target for version 2 completion. Save against the exact inspected revision so a concurrent checkpoint or lease renewal invalidates stale proof. Providers without proof retain the existing unresolved behavior; no task replay, storage schema or HTTP API is added.

- e82a6fa: Return persisted Project Pipeline error and end events to the initiating Assistant conversation, independently notify the initiating account, and expose authorized read/present tools for committed output references. Background delivery shares existing thread admission, preserves user stops and credential audiences, and reconciles durable execution identities without replaying uncertain turns.

  Centralize cumulative user-notification protocol profiles and client preference order in a shared contract. Use versioned names across the server, Web and Desktop; preserve existing wire profiles and notification behavior while adding v4 pipeline events. Replace feature-named Accept exports with USER_NOTIFICATION_ACCEPT_V1 through USER_NOTIFICATION_ACCEPT_V4 and the current USER_NOTIFICATION_ACCEPT default.

- e4673a3: Add an optional assistantId filter to ProjectAccessApi.listReadable. Apply existing actor access and Assistant binding policies in bulk while preserving unfiltered and archived-project behavior.

  Reduce Workbench loading time with deduplicated Assistant requests, smaller published Assistant queries and batched project authorization.

- 3b5785c: Add sandbox deployment declarations, invocation-scoped process and file contracts, optional process-private attachments, scoped trusted-plugin operations and passive sandbox reconnection. Capability identity remains stable across SDK copies; older adapters without these optional capabilities remain unsupported rather than falling back to host execution.

  These declarations require separately deployed host and sandbox implementations. They do not activate execution, change storage schemas or provide Coding-specific account behavior.

### Patch Changes

- Updated dependencies [e82a6fa]
- Updated dependencies [fd30d53]
  - @xpert-ai/contracts@3.43.0

## 3.42.0

### Minor Changes

- 67da3df: Add portable application notification channel declarations and installation-owned settings. Expose the string-keyed channel decision intake capability for authenticated transport adapters without requiring an Assistant event binding.

  Keep host integration permission resolution independent of plugin-local adapters that reuse the public service token.

- 67da3df: Add independently registered notification channel providers with host-bound recipient access and portable configuration forms. Use versioned channel settings and channel-neutral decision evidence; retain transport ownership in plugins. Deploy the host, clients and provider plugins together and apply the notification provider migration before enabling workers. The new action callback capability is `platform.notifications.channel-decisions.v2`.

  Reuse BaseStrategyRegistry for notification discovery and lifecycle, preserving package-independent channel IDs. Keep NamedProviderRegistry's owner-qualified naming contract unchanged.

### Patch Changes

- Updated dependencies [67da3df]
- Updated dependencies [782db84]
- Updated dependencies [782db84]
- Updated dependencies [67da3df]
  - @xpert-ai/contracts@3.42.0

## 3.41.0

### Minor Changes

- 8732e94: Use one standard SemVer matcher for Runtime and CLI profile compatibility, preserving exact installation and policy pins. Accept minimum-only and wildcard ranges, reject malformed declarations, and retain explicit prerelease admission. Codex declares >=0.159.2 for Runtime execution, native authentication, background transport and chat bridging without an implicit upper bound.
- 16f203e: Add immutable skill-package foundations: extract allowlisted runtime files from exact Git commits, verify file and package digests, and store snapshots under the current tenant and organization. Extend the existing skill-source provider contract with optional version-control operations, reusing its scoped registry and plugin lifecycle for skill evolution. Compose the GitHub transport into the existing GitHub source provider and add a Gitea source with self-hosted HTTP(S) configuration, discovery, installation, immutable reads, idempotent candidate/PR creation and merge verification; sources without the extension retain their discovery and installation behavior. Check capabilities before candidate writes, preserve ancestry and executable modes, and verify reviewed heads and merge provenance. Normalize legacy GitHub candidate receipts into repository-scoped change request references. Governance registration, publication and Project adoption are integrated in subsequent changes.
- a6558af: Expose typed pipeline participants and business outcomes through the existing subject resolver. Keep historical responsibility facts distinct from current account metadata and hide configuration choices from read-only viewers.

  Add a shared command for HTTP and Workbench responsibility updates, scoped to the authorized Project and current round. Domain adapters retain responsibility for eligibility, revisions, idempotency and audit records; configuring a participant does not execute work or grant approval.

- 27cae56: Let middleware providers customize Assistant template portability through provider registration metadata in the existing strategy registry, keeping the runtime middleware interface independent of template policies. Providers validate reusable options, omit instance bindings and restore compatible local bindings during upgrades; registered middleware with empty options can be shared without a policy declaration, while non-empty options require explicit migration rules.

  Preserve required nodes and tool switches for skill engineering, skill feedback and sandbox files. Move connector binding and skill dependency rules to their owning providers. Keep legacy publications readable without installed plugins while checking provider availability and imported options before installation and upgrade.

- 21f17b1: Add scoped conversation trees and delegated execution history to Project views. Resolve exact execution navigation through current access checks, retain directory and pipeline presentation state, and keep delegated outcomes distinct from business acceptance.
- 423c5d7: Expose the host View key and debug context to remote components. Reinitialize retained Workbench frames after a scope change so they resume requests against the new context. Preserve the existing complete initial-query validation and once-per-context initialization semantics, so language and theme updates do not overwrite user-edited queries; retain stale-response rejection, pinned-request invalidation and connection cleanup.
- d60bde8: Deliver typed nonterminal runtime diagnostics to the original caller with separate durable claims, preserve group continuation ownership, and authorize control of one existing Project task execution.
- 4d266aa: Define shared skill source, immutable version binding, feedback, evaluation and delivery contracts, and expose separate engineering and Workbench-management runtime capability interfaces for the skill engineering plugin. Keep publication, Project adoption and verified outcomes distinct; validate candidate paths, feedback references and explicit delivery retries at the input boundary.
- 59f270e: Allow an assigned independent reviewer with current engineering Project access to freeze private skill evaluation criteria through the default authenticated API. Serialize freezes with candidate edits, preserve immutable suites and idempotent receipts, and return the resulting revision without exposing inputs or expected answers in skill metadata or Agent workareas.

### Patch Changes

- 199a679: Add typed CLI authorization interactions and login lifecycle references. Codex profiles declare the structured account login protocol for their supported versions. Interaction data contains only bounded user prompts and excludes credentials and raw process output.
- b2e3503: Default account storage quotas to observation mode (`XPERT_STORAGE_QUOTA_MODE=observe`); retain explicit `enforce` mode, authorization, run concurrency admission, and temporary-space limits.

  On compatible NsJail runners, execute generated file helpers without a whole-workspace quota snapshot in observe mode. Coordinate mutations with the host file API through a filesystem lease, publish file contents atomically, and retain the original jail identity for uploads. Read-only helpers do not take the mutation lease. Arbitrary shell commands retain the bounded transaction and coordinate with file helpers; older runners retain their existing path. Mutating helpers enforce a 32 MiB per-file safety ceiling independently of account storage, and failed creates no longer fall back to replacing uploads.

  Roll out the API/SDK and NsJail runner together to enable the independent file channel. This does not remove the legacy shell transaction's limits or make unsynchronized external filesystem writers transactional.

- Updated dependencies [91d7767]
- Updated dependencies [199a679]
- Updated dependencies [9671c8f]
- Updated dependencies [16f203e]
- Updated dependencies [a980047]
- Updated dependencies [2d4cf18]
- Updated dependencies [6f0d06b]
- Updated dependencies [a6558af]
- Updated dependencies [21f17b1]
- Updated dependencies [d60bde8]
- Updated dependencies [4d266aa]
- Updated dependencies [07956d9]
- Updated dependencies [59f270e]
- Updated dependencies [4fb8f50]
  - @xpert-ai/contracts@3.41.0

## 3.40.0

### Minor Changes

- 2e24728: Assign human pipeline gates to organization accounts, user groups, or project roles in Web and Bosi application settings. The platform resolves eligible accounts for personal notifications and verifies current membership before accepting a decision. Existing applications can retain their saved user assignments.

### Patch Changes

- 32a0ca0: Show pending human approvals first in the project pipeline node dialog. Approvers can review evidence and select an outcome before submitting their decision.

  Display evidence properties and arrays as nested lists, with formatted Markdown for summary and markdown fields in the approval and evidence views.

  Document the optional `summary` and `markdown` evidence fields on the plugin SDK's evidence resolver.

- Updated dependencies [9046284]
- Updated dependencies [eaa6101]
- Updated dependencies [e39193c]
- Updated dependencies [7036731]
- Updated dependencies [e4ac458]
- Updated dependencies [2e24728]
- Updated dependencies [48df540]
- Updated dependencies [05e4a0b]
  - @xpert-ai/contracts@3.40.0

## 3.39.0

### Minor Changes

- 8529cf0: Let Assistant capabilities declare existing workspace MCP connections by an opaque binding key and required enabled tools. Resolve authorized connections during setup, preview and installation, track graph ownership for disablement, and recompose saved selections before replacing an installed Assistant's base draft.
- 8b46342: Allow installed file editor plugins to open and save standalone Assistant files
  using the published Assistant's authorization and volume scope. Preserve file
  revision checks and keep download references bound to the authorized volume.

### Patch Changes

- c00d8c1: Allow artifact types to opt authenticated share viewers into downloading generated files.
- 8295c71: Require an explicit runId for pipeline cancellation instead of expectedRevision. Pin the confirmation dialog to the observed run, preserve authorization and request idempotency, and report a historical run's terminal state without touching a newer run. API and UI consumers must update together; revision-only cancellation requests are rejected. Retry and next-round revision checks remain unchanged.
- Updated dependencies [8529cf0]
- Updated dependencies [261e450]
- Updated dependencies [fd1ddcd]
- Updated dependencies [c00d8c1]
- Updated dependencies [8295c71]
- Updated dependencies [426a843]
- Updated dependencies [d15d7e6]
- Updated dependencies [4c9e182]
  - @xpert-ai/contracts@3.39.0

## 3.38.1

### Patch Changes

- a98f2e2: Support organization-owned application setup, published role bindings, and in-place completion of existing installations.
- fdc02dc: Keep up to three verified recent tool images in a current image-inspection request so sequential reads can be compared. Bound history to the same user turn and twelve messages, prioritize current images, revalidate access and hashes, and keep pixels out of persistent checkpoints.
- Updated dependencies [338aa7c]
- Updated dependencies [a98f2e2]
  - @xpert-ai/contracts@3.38.1

## 3.38.0

### Minor Changes

- 2a774c5: Add the turn-scoped `ConversationRuntimeCapability` with `publishWidget()`. Allow plugins to publish and restore A2UI Widgets and register one scoped Widget action provider per Widget type with an explicit set of handlers from their own Nest modules. The host resolves durable references for live messages and history, dispatches authorized actions through a shared ChatKit endpoint and removes providers and handlers when their installation is unloaded. Plugin-owned strategy decorators can declare a registration category and name for ownership and conflict checks before module initialization.

  Expose `NamedProviderRegistry` as an opt-in shared registry for validated, owner-qualified providers with strict conflicts. Consolidate discovery, scoped name lookup and subscription cleanup in `BaseStrategyRegistry` while preserving ordinary registry naming and replacement behavior.

### Patch Changes

- a6266ef: Allow trusted artifact document hosts to opt an iframe into file downloads when mounting it.
  - @xpert-ai/contracts@3.38.0

## 3.37.2

### Patch Changes

- Updated dependencies [ddeee0f]
- Updated dependencies [7426cdf]
- Updated dependencies [14635d6]
  - @xpert-ai/contracts@3.37.2

## 3.37.1

### Patch Changes

- @xpert-ai/contracts@3.37.1

## 3.37.0

### Minor Changes

- c4ee3aa: Add explicit catalog refresh, indexed cursor reads and suppression-only path coverage for Spaces. Preserve live source authorization while bounding candidate reads and remove repeated Project checks within one page request. Validate persisted path metadata before using it to suppress duplicate files.

### Patch Changes

- Updated dependencies [f417c34]
- Updated dependencies [50dd6cf]
- Updated dependencies [793e1f4]
  - @xpert-ai/contracts@3.37.0

## 3.36.0

### Minor Changes

- c051e4f: Add scoped Event Inbox sources, durable receipts, partitioned recovery, and binding controls.
- Add shared contracts and SDK support for operation-based collaboration, version-bound selections, authorized content transfer, provider-owned files, and isolated browser draft bindings. Keep domain persistence in the resource provider while reusing platform authorization and transport.

  Preserve source-issued certification and exact values in analysis evidence, add bounded query reuse with current permission and source checks, and support explicitly accepted group result delegation. Restrict project member responses to public identity fields.

  Adopt the published ChatKit and Workbench packages, integrate local draft storage in Cloud views, and expose approved tool calls to live MCP App views through the existing client-tool execution path.

  Allow native ARM64 browser-video builds with a digest-pinned multi-platform Playwright base while retaining the existing AMD64 child image. Document collaborative artifacts, Sheets, trusted data, deployment and recovery in English and Chinese.

- 4a9bad9: Allow ordinary task replies, structured runtime data and empty replies without requiring a report. Replace the unreleased coding-review envelopes with plain Markdown; report files and artifact delivery remain optional. Pin review result identity and digest in explicit coordinator decisions, use natural-language rework feedback, and recover report/artifact delivery without rerunning completed execution. Deploy the matching runtime plugin and host together; old result protocols and data formats are not supported.
- 4a288f9: Expose the Workbench iframe bridge at `@xpert-ai/plugin-sdk/remote-component` so independently built plugin views can request data and run actions in the active scope. Host appearance is passed to the view for rendering.

  Project owners and managers can review customer intent routing across conversations in Workbench, inspect the original turn, and retrieve the receipt for each decision.

### Patch Changes

- 6889e73: Pin confirmed invocation completion independently of result delivery recovery. Reduce repeated coding delivery context, clarify node execution statistics, and guide feedback-linked rework and evidence-based final reporting.

  Historical invocation snapshots without a confirmed completion timestamp leave runtime timing unavailable instead of deriving it from later metadata updates.

- Updated dependencies [c051e4f]
- Updated dependencies
- Updated dependencies [ab3a8ed]
- Updated dependencies [4a9bad9]
- Updated dependencies [4a288f9]
  - @xpert-ai/contracts@3.36.0

## 3.35.0

### Minor Changes

- 6b9b857: Add a host-owned Project Pipeline node for approved plugin archive installation. Capture exact human-gate input evidence, reauthorize the publisher on recovery, and keep bounded MCP test access separate from deployment.
- eb44fd1: Share Project configuration between Cloud and Assistant Workbench through a portable view with scoped member, skill, connector and automation editors. Keep project access, configuration revisions and task run-as consent in the owning services, and launch OAuth using short-lived single-use browser tickets.

  Expose configuration operations through a View-independent ProjectConfigurationApi with trusted actor/project scope and concrete business methods. Keep View action parsing inside the independently registered configuration plugin module.

- 4e56d50: Expose the existing validated Project task snapshot in Runtime context without reply routing, new permissions or environment-specific task dispatch. Runtime adapters can combine task purpose with the host runner receipt to provide workspace instructions. Clarify coordinator and Coding Runtime responsibilities in the cloud-coding skill to avoid nested CLI execution and untracked Shell fallback during delegated delivery.
- 8a639bb: Define execution review, pinned review subjects, structured findings and rework references for Project tasks. Reuse ProjectTasksApi for scoped, read-only acceptance receipts; keep the passing execution-review requirement in the Coding Project plugin. Validate safe relative candidate and evidence paths without imposing Computer snapshot directory exclusions on generic task reports.
- 674b534: Add schema-defined, non-secret Project type configuration with scoped access, revision-checked updates, and a managed database migration. Expose the effective task duration within tenant execution limits and preserve configuration defaults separately from saved overrides.

### Patch Changes

- db88c62: Renew invocation startup leases for up to ten minutes while the launch owner remains active. Pin each startup owner, preserve revision checks, and stop renewal after cancellation, ownership changes, expiry or persistence failure. Clear the startup fence when launch completes. Renew short leases before expiry while preserving the default heartbeat frequency.
- f5b727d: Define explicit, versioned task-result file references and an optional operation on the existing execution runner. Reuse relative-path validation and the existing result envelope; hosts verify bounded file bytes and SHA-256 without changing task acceptance or artifact-export authorization.
- Updated dependencies [6b9b857]
- Updated dependencies [5bfc27b]
- Updated dependencies [c238eb6]
- Updated dependencies [7c65f33]
- Updated dependencies [1e59570]
- Updated dependencies [608ce5f]
- Updated dependencies [eb44fd1]
- Updated dependencies [8a639bb]
- Updated dependencies [674b534]
- Updated dependencies [b0ef7bf]
- Updated dependencies [bd53631]
  - @xpert-ai/contracts@3.35.0

## 3.34.0

### Minor Changes

- 31fa495: Add atomic acceptance and group-scoped placement of published Artifact grants, with authenticated source-management and conversation-scoped list, read, query and removal endpoints. Reuse the Artifact library viewer while keeping group references out of ordinary Project catalogs and retaining legacy source authorization.

  Read integrity-checked fixed version bytes and revalidate grants, group membership, reference state and provider registration before releasing presentation results. Keep authoring Project identity separate from the group's runtime Project. Interactive queries require an explicit type allowlist and use the current viewer's data permissions; drafts, export and source file browsing are not exposed.

- 31fa495: Add the OS foundation for explicit cross-project use of a fixed published Artifact version by one group in the same organization. Source managers issue expiring read grants, group owners accept or remove them, and source managers can revoke them. Recheck group membership, the bound runtime Project, source status and resource policy on each authorized read; persist lifecycle and access audits.

  Artifact types must opt in to authenticated group use and can enforce resource-specific delegation policy. Grants do not confer source Project membership, data query permissions, draft access, editing, export, copying or onward sharing. Viewer/reference APIs and application integration follow in separate batches.

- 8d2caf2: Provide a host-owned conversation resource directory for current Project content and accepted references in the exact group audience. Add semantic type, origin and cursor filters to Resource Assistant discovery, and support authorized Project content navigation in group conversations. Revalidate runtime membership, project binding and reference grants without copying shared resources into Project catalogs.

  Reuse the canonical resource locator in group links and live navigation events. Normalize historical flat reference/content IDs when reading persisted messages, while new messages use only `resource.kind` and `resource.id`.

- 31fa495: Add explicit group analysis consent, exact published binding delegation, scoped resource query tools, execution audits and post-query/publication authorization checks. Keep existing read grants view-only and preserve upstream viewer data permissions.

  Resolve analytics from the existing Artifact Type registration and execute through Analytics Runtime independently of presentation providers. Share fixed-version content checks between viewing and analysis, retain domain parameter constraints, and keep group execution APIs internal to the host.

- d500d54: Define fixed-version group resource grants, references, bounded analysis policies and Workbench navigation contracts. Add opt-in artifact type validation, optional Artifact Type analytics bindings and query-provider sharing checks and a typed grant-management capability for external authoring plugins.

  Keep source and runtime Project identities separate, and defer the legacy short-ID generator until first use so importing shared contracts remains compatible with embedded View CSP. Runtime authorization, query execution and client workflows follow in separate changes.

- 58f86f3: Allow resource type providers to declare public icons and carry them into authorized group resource navigation cards. Keep legacy links compatible and retain live authorization when opening.

### Patch Changes

- f36d183: Use a dedicated direct creation path for group Projects while retaining application-managed provisioning. Recover interrupted content initialization without overwriting owner edits or Project classification, and reject entity-managed types, unavailable types and conflicting existing Projects from direct creation.

  Name the shared implementation `ensureProject` in `project-provisioning.ts`. Clarify that an `updated` result includes initialization recovery for an existing Project and does not necessarily indicate metadata changes.

- 7e9e3db: Support a separate browser-reachable signing endpoint for private S3-compatible buckets, preserve object content types through unified uploads and quota wrappers, validate signed URL expiry, encode public object keys, and invalidate tenant settings caches after changing the default provider. Document the POSIX Workspace/Artifact boundary and add real MinIO regression coverage.
- 8ba2e83: Expose an installation-bound asynchronous PluginContext.readConfig() method that reads current configuration from the database on demand, without background polling. Preserve scope and runtime artifact boundaries and fail explicitly on unavailable or invalid configuration. The synchronous config snapshot remains compatible with existing plugins.
- 04954f6: Scope decorated Tool component keys to their owning plugin. Reject conflicting root-module provider declarations before Nest construction and report the failed plugin without blocking healthy platform traffic. Keep deployment convergence strict and preserve artifact identity, lease and recovery fences.
- Updated dependencies [31fa495]
- Updated dependencies [31fa495]
- Updated dependencies [3c37f0f]
- Updated dependencies [8d2caf2]
- Updated dependencies [31fa495]
- Updated dependencies [fc9bd43]
- Updated dependencies [31fa495]
- Updated dependencies [23d499f]
- Updated dependencies [1c02f14]
- Updated dependencies [591a751]
- Updated dependencies [0e41849]
- Updated dependencies [d3523eb]
- Updated dependencies [e31bdce]
- Updated dependencies [d500d54]
- Updated dependencies [58f86f3]
- Updated dependencies [04954f6]
  - @xpert-ai/contracts@3.34.0

## 3.33.1

### Patch Changes

- @xpert-ai/contracts@3.33.1

## 3.33.0

### Minor Changes

- 7e89657: Add bounded Artifact Document query scheduling, separate queue and execution deadlines, request reuse and supersession, source execution status callbacks, and grouped query delivery. Preserve per-document authorization, replay checks and live dispatch protection.

  Include the shared SDK runtime update in API and Web application releases.

### Patch Changes

- @xpert-ai/contracts@3.33.0

## 3.32.0

### Patch Changes

- a35bd1f: Carry validated public provider diagnostics through Analytics discovery, queries and Agent tool messages with execution correlation. Preserve unknown-error redaction and revalidate access before exposing provider causes.
- Updated dependencies [a35bd1f]
- Updated dependencies [e7b2da6]
- Updated dependencies [56c6c5e]
  - @xpert-ai/contracts@3.32.0

## 3.31.0

### Minor Changes

- 3f43604: Reuse each published Assistant's technical account for background execution. Keep Assistant identity and resource checks in server-ai while managed queues restore generic account identities. Preserve human configuration and approval permissions, existing View identity and audit mechanisms, and model access and billing boundaries.

### Patch Changes

- 6561b42: Expose optional source-declared column metadata in AnalyticsProviderResult for schema-aware authoring without changing strict binding validation or runtime APIs.
- Updated dependencies [3f43604]
- Updated dependencies [7895e19]
  - @xpert-ai/contracts@3.31.0

## 3.30.2

### Patch Changes

- Updated dependencies [6296d57]
  - @xpert-ai/contracts@3.30.2

## 3.30.1

### Patch Changes

- @xpert-ai/contracts@3.30.1

## 3.30.0

### Minor Changes

- d573a89: Allow Analytics Definition owners to publish or revoke organization visibility for immutable script and declared-file snapshots. Keep private source restrictions in discovery and revalidate the current viewer's upstream access on execution.

  Support provider-opted-in repair of legacy Artifact file bindings when sharing, validating source identity, every saved payload and existing link policy while preserving ownership and versions. Report unavailable authenticated presentation support separately from missing or inaccessible content.

- 98c31e4: Export OpenAICompatibleEmbeddings for model plugins to reuse authoritative per-request usage callbacks. Preserve transport batching/retry behavior, capture provider usage before vectors discard it, and keep accounting callback failures outside the transport retry loop.
- d7ce6da: Add explicit tenant integration grants for selected or all organizations, separated into configuration, invocation, and Assistant binding purposes. Enforce the same policy during discovery and runtime consumption without exposing credentials or widening management access.

  Provide tenant authorization controls, scope labels, and disabled unavailable selections in Cloud. Supply the persisted Assistant scope when publishing triggers, and expose usage-aware integration reads to plugins.

  Coordinate deployment with the WeCom plugin update for xpert-ai/xpert#1269. Apply the integration sharing schema through the normal schema-sync deployment gate; existing tenant integrations remain private until an administrator grants access.

### Patch Changes

- Updated dependencies [d573a89]
- Updated dependencies [785f4db]
- Updated dependencies [fa765b0]
- Updated dependencies [f5eec71]
- Updated dependencies [d7ce6da]
  - @xpert-ai/contracts@3.30.0

## 3.29.1

### Patch Changes

- a870de9: Allow channel plugins to supply stable chat source identifiers through the shared TChatFrom and RunSource contracts without adding each provider to the platform's literal list. Accept nonempty producer identifiers in handoff routing configuration while preserving exact source, tenant, and organization matching. Keep legacy source values and persisted conversation attribution unchanged, and let the agent chat dispatch contract inherit the shared source type. Existing channel plugins require no payload migration; new plugins need the updated contracts when compiling. Source attribution remains separate from execution identity and authorization.
- Updated dependencies [ccc040b]
- Updated dependencies [a870de9]
- Updated dependencies [1f1c7b7]
- Updated dependencies [5449238]
  - @xpert-ai/contracts@3.29.1

## 3.29.0

### Minor Changes

- 78cd9c0: Expose project Artifact references through Content Catalog and the Artifact Library capability. Add authenticated read-only viewing, pinned version selection, reusable sharing and explicit copy policy without creating shares during collection or viewing.

  Expose provider-owned localized Artifact type names in Spaces lists, cards and share management so shared conversations remain recognizable independently of the reference relationship.

- 78cd9c0: Add ArtifactTypeProvider contributions with loader-owned namespace, explicit installation binding, content validation, sharing restrictions, and snapshot or authenticated presentation modes. Persist typeBinding on Artifact and deny unbound or unavailable types without fallback. Reuse the existing Artifact runtime API and Presentation Provider protocol.

  Implement conversation snapshots as a built-in Artifact plugin, retaining the ChatKit read-only message UI and source authorization. Add an isolated anonymous snapshot viewer without a query channel; keep authenticated queries scoped to the current viewer and matching plugin installation. Remove the previous host-only source-policy contract. Existing experimental untyped records are not automatically converted.

- 4b07221: Add the built-in administrator execution-observability plugin with an expandable Assistant/conversation timeline and five read-only analysis tools. Reuse scoped existing execution and usage records, preserve unknown lifecycle phases and costs, and ship shared shadcn/Tailwind remote assets without new tables.

### Patch Changes

- 3b03ad7: Delegate scoped database workbench discovery and location handling to registered plugins. Preserve actor authorization, source revision checks and independent connection cleanup without a built-in engine allowlist.

  Breaking SDK change: remove the legacy SQL adapter, dialect validation and quoting exports. Database plugins now own these implementations; SQL consumers migrate to the plugin-repository sql-workbench helpers. Strategies explicitly declare workbench support and runners accept the requested DatabaseLocation. Upgrade the MySQL/Doris, PostgreSQL, HANA and DB Studio plugins together with this SDK; old plugins without the registration opt-in are unavailable to the scoped workbench until upgraded.

- Updated dependencies [78cd9c0]
- Updated dependencies [78cd9c0]
- Updated dependencies [4b07221]
- Updated dependencies [b459105]
- Updated dependencies [78cd9c0]
  - @xpert-ai/contracts@3.29.0

## 3.28.0

### Minor Changes

- 15e3ad0: Preserve durable MCP control delivery and checkpoint tool identity across replicas and input continuation. Keep task receipts separate from business output, complete official recovery migrations, and verify the full Assistant/Pipeline-to-Sandbox chain with independent processes and storage.

  Require actual AssistantTask settlement evidence before Pipeline cancellation completes, and register the control entities in the official schema catalog.

- 7535029: Support automatic Agent runtime bindings across Computer, SDK, process and external service transports. Preserve existing execution protocols and interactive approvals while removing user profile/binding forms. Derive authorization from the current actor and Assistant, and resolve launch settings from installed strategies through a scoped capability, without a host runtime inventory. Old configuration is not migrated or reused.
- b21c640: Persist MCP execution ownership before sending work, redeliver original-generation control and retain settlement until handlers and attached work actually finish. Add a negotiated control receipt, unique task admission, non-replaying input continuation, and conversation pause/termination bridges. Include conservative migration for legacy tasks.
- 4820bf3: Add pinned runtime host/generation targets, descendant completion evidence, original-host control compensation, and a shared process supervisor. Legacy receipts remain unconfirmed; unsupported supervision cannot release controlled work.
- 47c4d17: Bind Sandbox jobs and host callbacks to durable execution generations. Redeliver original-target control, retain capacity until runtime and attached work actually settle, prevent implicit replay, and support explicit retries of settled generations. Add provider evidence and conservative legacy migration.
- f9b312a: Add a Project-scoped content catalog with explicit model and edit-protocol compatibility, editor preferences, safe source fallback and revision-bound search projections. Resolve stable catalog identities to authorized plugin selections, permit on-demand Project editor discovery independently of Assistant tools, and authorize Project-owned Artifact drafts through current member rights.

  Provide a reusable Assistant capability composition helper. Preserve unacknowledged and offline collaboration updates across reconnects, invalidate pre-archive CAS revisions on restore, and admit direct chat runs before persisting recovery checkpoints. Requires coordinated host, SDK, ChatKit and resource-plugin deployment.

  Keep failed collaboration projections retryable: reject failed queue attempts, recover stale durable checkpoints after restart, and replay only the latest active document state without requiring an open browser.

  Return explicit access/unavailability errors for stale client actions after a resource provider is uninstalled, while preserving authorized read-only source backups.

  Reuse the shared I18nObject contract for content type and implementation labels instead of introducing a separate mandatory bilingual shape.

  Persist credential-free, immutable create/copy intents and recover them after restart. Reconcile source projections and notify knowledge observers using current Project membership and Assistant access. Add revision-checked Artifact draft recycling that revokes shares atomically; restoring a draft never republishes previous links. Apply `20261026_content_operations.sql` before enabling the maintenance worker.

### Patch Changes

- 9585d4e: Resolve custom native model capabilities and credentials from the authorized provider model record. Pass the selected model's reasoning effort to Codex, accept namespaces containing only client-executed Responses tools, preserve budget callbacks across separate LangChain module copies, and report sanitized native transport diagnostics.
- 8741bfe: Report old/new argument line counts and actual file additions/deletions after sandbox edits. Compute line differences in the existing sandbox process without Git or temporary files, with bounded comparison work for broad rewrites. Unchanged replacements succeed with a zero diff. Sequential batches retain per-edit feedback and partial progress; unavailable statistics never prevent editing.
- Updated dependencies [4995ec0]
- Updated dependencies [1c7c7dc]
- Updated dependencies [15e3ad0]
- Updated dependencies [b21c640]
- Updated dependencies [4820bf3]
- Updated dependencies [4a22aea]
- Updated dependencies [47c4d17]
- Updated dependencies [f9b312a]
- Updated dependencies [a724133]
  - @xpert-ai/contracts@3.28.0

## 3.27.0

### Minor Changes

- 52a3241: Let Assistant capability providers explicitly opt into parameter-free creation switches through supportsQuickCreation. Cloud discovers these options from the server instead of hardcoding Project management, so Spaces and future plugins can participate without bespoke UI. Preserve model authorization, existing capabilities and revision-checked composition; apply and save all selected capabilities before publication.
- 078e6fe: Allow trusted Artifact document hosts to opt into exact HTTPS origins for scripts, styles, fonts and images while preserving the offline default and blocking direct data requests, frames, workers and eval. Share resource checks between preview routing and the document CSP.

  Preserve safe analytics error codes, failure stages, retryability and localized repair guidance in both HTTP responses and Agent tool errors. Distinguish read-only SQL rejection, parameter binding failures and output contract mismatches without exposing private provider errors. Add browser isolation coverage and regression cases for parameterized Doris month filters.

### Patch Changes

- 147683a: Preserve reasoning and cache token details in priced LLM receipts so Model Gateway can validate and settle reasoning-model calls. Keep usage with unavailable or inconsistent pricing pending settlement instead of treating it as a successful zero-point charge. Add regression coverage from the SDK callback through gateway validation and idempotent membership ledger settlement.
- d6efa08: Keep API startup available when an external plugin pipeline contribution fails contract validation, including legacy templates that omit projectTypes. Isolate constructor and discovery validation failures, exclude invalid contributions from the catalog, and report scoped diagnostics without payload values. Preserve strict explicit registration, built-in validation, dependency injection and non-validation errors.
- c3509ee: Expose `ProjectAssistantBinding` and return `assistantBindings` from managed Project provisioning so native pipeline applications can bind role executors by plugin, template and agent identity. These are resolved role requirements; `xpertIds` remains the Project membership list.
- de45823: Keep document source contracts browser-safe and include their transitive types in
  the isolated Cloud build. Register durable display snapshots and conversation
  revisions in the packaged SQL migration flow so clean databases initialize in
  dependency order and existing deployments receive the required fields.
- Updated dependencies [52a3241]
  - @xpert-ai/contracts@3.27.0

## 3.26.2

### Patch Changes

- d80b159: Include Poppler and validate LibreOffice, fonts and two-page UTF-8 extraction before document preview execution. Add the isolated LibreOffice NsJail binding and retain dependency, conversion, extraction and timeout diagnostics. Publish a new Runtime Suite artifact and regenerate production digest bindings through the release workflow; existing production locks are not changed by this source fix.
- 389933d: Require pipeline templates to declare their supported application and project types. Filter the configuration catalog and enforce the persisted project type when saving configurations and starting runs, so templates cannot execute in unrelated projects.

  Upgrade pipeline contributions together with the host and create compatible configurations for typed projects; legacy definitions without an explicit project type are not implicitly accepted. Preserve runtime scope in the remote-view preview host for realistic plugin verification.

  This release intentionally remains on the 3.x patch line. Before upgrading, add
  explicit `projectTypes` declarations to existing pipeline contributions and saved
  templates. Older templates are rejected; no compatibility fallback is provided.

- Updated dependencies [389933d]
- Updated dependencies [32d695d]
  - @xpert-ai/contracts@3.26.2

## 3.26.1

### Patch Changes

- c553b26: Introduce one canonical Analytics source model and runtime for database connections, versioned Definitions and Artifacts. Add scoped configuration management and settings UI, and restrict DataSource Types to real database drivers. Remove versioned protocol adapters and migration inventory. Analytics plugins and saved documents must use the canonical source envelope; this release intentionally does not decode historical Bindings.

  Use the shared JSON Schema form and Zard controls for Analytics settings, including nested schema references, union choices and JSON values. Fix the settings navigation icon.

  Add scoped Agent definition authoring, provider inspection/preflight, and retry-safe immutable registration. Make Analytics settings a management-only surface.

  Resolve unnamed MCP servers consistently between automatic definition discovery and the MCP runtime, and reject ambiguous normalized server identities.

  Explain duplicate-grain validation failures to Agent tools without exposing upstream errors, enabling repair of search-result tables that contain multiple snippets per URL.

- d55c27c: Use an empty configuration only when middleware options are omitted across tool preview, testing, execution and View runtime resolution, including previously published Assistant nodes. Preserve explicit invalid values for provider validation and keep runtime node context consistent without rewriting saved graphs.
- a6f9323: Allow signed-in Assistant sessions to start Project pipelines with live Project, Assistant and Connector permission checks, without development-only environment or Project allowlists. Preserve durable delegation requirements for resource credentials and log safe diagnostics when pipeline observation is deferred.

  Resolve saved pipeline subjects to their authorized business Workbench view through an optional subject adapter entry, so opening the business workspace stays inside Bosi and selects the associated review.

  Make pipeline cards and headers more compact, add persistent zoom and fit-to-view controls, and combine zoom with the status bar. Separate sequential steps and logical nodes into dependency-ordered columns with dedicated control headers and dividers, and place lane execution indicators at the bottom right.

- 37ae32f: Centralize GitHub App settings in system integrations, including App slug and protected credential fields. Reuse the built-in integration read permission service for signed callbacks, with tenant-only integration selection and secret-preserving partial updates.

  Add an optional integration.readConfiguration(id) capability bound to the plugin scope by the host. Validate tenant, organization and declared integration access inside the capability; system configuration resolves in the Default tenant without request context. Keep existing runtime read APIs compatible and keep PluginContext free of configuration storage details.

  Return a client validation error for invalid plugin configuration without exposing rejected configuration values.

  Add a validated, provider-independent workspace Connector command contract with optional authentication-method and system-integration constraints. Resolve capabilities from Connector declarations for both OAuth and API key methods, pin the host-owned dialog, and reject conflicting active or pending shared connections. Keep provider-specific policies and error guidance in plugins.

  Keep narrowly scoped login and plugin recovery routes reachable through their existing authentication and authorization guards when plugin version drift makes the runtime unready. Continue fencing business traffic and all new requests during shutdown drain.

  Move GitHub System Integration into the automatically loaded built-in plugin. Register its metadata and configuration handling through IntegrationStrategy, add a generic prepareConfig hook, and preserve existing integration IDs, provider keys, OAuth-only settings and saved secrets.

- Updated dependencies [c553b26]
- Updated dependencies [d55c27c]
- Updated dependencies [37ae32f]
  - @xpert-ai/contracts@3.26.1

## 3.26.0

### Patch Changes

- Updated dependencies [f0590e2]
- Updated dependencies [23b505e]
- Updated dependencies [d3ad3a5]
  - @xpert-ai/contracts@3.26.0

## 3.25.0

### Minor Changes

- 3e0460d: Align the core platform packages on a shared release line. API, Cloud, Contracts, SDK and server foundations move together to the next minor version.
- 1b5096f: Validate provider credentials before saving by reusing model discovery when supported, or by testing a user-selected model or endpoint. Expose an optional SDK validation policy and typed preview API, show discovered models and actionable authentication errors, and repeat validation on save without persisting the test target.
- 1cd5a33: Expose a governed REST client runtime for enabled read-only operations on existing OpenAPI connections. Reuse platform credentials and permissions, pin operation contracts, and bound JSON transport without redirects.

### Patch Changes

- 4ff6010: Use the resolved model context window consistently for primary calls and context compression. Preserve explicit provider limits and remove model-name guesses that can incorrectly reject summary input for custom endpoints.
- 8a0c256: Expose configuration tabs for existing MCP Publication plugin sources, rendered from each bound provider's `configSchema`. Preserve schema UI metadata, mask saved secrets and reject stale saves without changing ordinary toolset registration or installation.

  Allow native providers to validate connection values before persistence. Preserve array secrets by their source reference when entries are moved or removed, and reject ambiguous or mismatched references. Avoid eager tag joins when locking connection rows on PostgreSQL.

  Allow administrators to delete disabled MCP services after confirmation, clearing publication records and installation references while retaining source plugins and tools. Removing shared-service admission in an organization only removes that organization's access and records.

- Updated dependencies [3e0460d]
- Updated dependencies [babce0b]
- Updated dependencies [c2b52ba]
- Updated dependencies [ba77738]
- Updated dependencies [0f55121]
- Updated dependencies [8a0c256]
- Updated dependencies [854a4c0]
- Updated dependencies [1b5096f]
  - @xpert-ai/contracts@3.25.0

## 3.24.0

### Minor Changes

- 2e7af88: Expose McpClientRuntimeApi (platform.mcp.client) for governed access to existing MCP connections. Initially tools.list/call enforce read-only selection, current-viewer authorization, pinned schema contracts and execution limits.

## 3.23.1

### Patch Changes

- Updated dependencies [c4f9bb3]
  - @xpert-ai/contracts@3.23.0

## 3.23.0

### Minor Changes

- 616bab6: Add the SandboxWorkspaceMount contract and optional workspaceMounts provider creation option for mounts resolved after application authorization. Include conversation scope in application-side Sandbox acquisition and cache identity without forwarding business authorization context to providers.

### Patch Changes

- Updated dependencies [5afe7d1]
- Updated dependencies [94dd967]
- Updated dependencies [8ecf7b0]
- Updated dependencies [94dd967]
- Updated dependencies [616bab6]
- Updated dependencies [ddeb74f]
  - @xpert-ai/contracts@3.22.0

## 3.22.2

### Patch Changes

- 4e29238: Resolve Agent Plugin connector definitions from persisted tenant and organization configuration so catalogs, OAuth callbacks and runtime calls work across API replicas and restarts. Preserve historical connector identities and authentication methods when a native provider replaces generic MCP OAuth.

  Allow supported connectors to select or create a system integration in the connection dialog, remember its ID for reconnects, and resolve application credentials using the connection's persisted scope. Generate integration names automatically and deduplicate retries. GitHub requires the companion GitHub Connector plugin update to expose this flow and replace dynamic client registration.

- Updated dependencies [3b7f2cd]
  - @xpert-ai/contracts@3.21.3

## 3.22.1

### Patch Changes

- 558b1cd: Add provider model discovery and incremental imports for LLM, embedding, and rerank models. Preserve edited configuration across synchronization, expose model sources and editable limits, and apply the synchronized catalog to model selection and execution access.
- Updated dependencies [f60db7b]
- Updated dependencies [558b1cd]
  - @xpert-ai/contracts@3.21.2

## 3.22.0

### Minor Changes

- 795f24a: Unify managed Assistant application state under WorkspaceFilesRuntimeCapability.appData(). Resolve namespaces from loaded plugin metadata; revalidate the current actor and published Assistant on every operation. Shared workspaces remain supported unless the application requires user isolation. Reuse atomic Volume writes and shared-filesystem locks, and protect .apps from generic Files, downloads, parser inputs and sandbox file uploads. Preserve Studio draft access through explicit authoring authority.

  NsJail Runner protocol 3 masks .apps with an empty read-only mount and blocks file RPC access. Upgrade the Runner before the API; older Runners fail closed. Local Shell is trusted development execution and does not provide OS isolation. No old application data is migrated.

  Pin application handles to their original workspace, and reject private file projections after a switch to shared storage. Renew lock leases only after successful filesystem heartbeats, verify lock ownership before mutations, and preserve replacement owners on release. Reject root aliases into managed data and protect managed descendants during recursive deletion.

### Patch Changes

- a2e5e2c: Check required permissions by membership instead of counting matching role records. Duplicate enabled grants no longer deny Project catalogs or substitute for a different missing permission. Apply the same behavior to the server and Plugin SDK request contexts.
- 672810f: Preserve authorized MCP App results after interactive sessions expire and allow explicit recovery without rerunning the original tool. Recheck current message, Assistant and connector access, prevent stale replicas from replacing renewed sessions, and remove saved history with its owning conversation or messages.

  Expose a server-only View middleware runtime capability so plugins can reuse authorized Assistant configuration and connector bindings without inventing an Agent execution. Redact session credentials from HTTP request URLs and query logs.

  When TypeORM schema synchronization is disabled, apply `packages/server-ai/src/mcp-app-runtime/migrations/20261012-mcp-app-history.sql` before deploying the history and recovery endpoints.

- Updated dependencies [e42fc94]
- Updated dependencies [7de8eae]
- Updated dependencies [f304e7b]
- Updated dependencies [d9db433]
- Updated dependencies [f816d25]
  - @xpert-ai/contracts@3.21.1

## 3.21.1

### Patch Changes

- ae1fb5f: Add scoped knowledgebase discovery, readiness and action-permission APIs with authorization-aware cursor pagination. Preserve the legacy list behavior with deprecation guidance, and fail indexing when supplied generated-image semantics are invalid instead of indexing placeholder content.

  Clarify runtime and provisioning API responsibilities, and organize the SDK guides into English documentation with updated navigation, branding, package assets and cross-references.
