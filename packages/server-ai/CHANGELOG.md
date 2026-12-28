# @xpert-ai/server-ai

## 3.45.0

### Minor Changes

- 241b4bd: Move Assistant settings evolution to the React Workbench View provided by
  `AssistantSettingsViewProvider`. Keep the legacy Angular XpertSettings entry
  points available with deprecation guidance while adding the shared settings
  schema and Workbench View support for prompt, URL and view starters.

### Patch Changes

- eb7cb66: Share the Explore catalog directories between Cloud and Desktop through organization-scoped remote components. Keep the catalog panels in the remote component package and preserve their instances while switching tabs.
- Updated dependencies [241b4bd]
- Updated dependencies [25bc70d]
- Updated dependencies [eb7cb66]
    - @xpert-ai/contracts@3.45.0
    - @xpert-ai/server-core@3.45.0
    - @xpert-ai/plugin-sdk@3.45.0
    - @xpert-ai/desktop-protocol@0.5.20
    - @xpert-ai/server-auth@3.45.0
    - @xpert-ai/server-common@3.45.0
    - @xpert-ai/server-config@3.45.0

## 3.44.5

### Patch Changes

- f1f8c7a: Upgrade the ChatKit UI and types packages to 0.35.1 and refresh the isolated
  application locks for the latest ChatKit release.
- b1ccfee: Open project pipeline business entries in the Assistant Workbench with the resolved View and maximized layout across Cloud and Desktop. Reject legacy pipeline snapshots with an explicit migration message.
- Updated dependencies [f1f8c7a]
- Updated dependencies [b1ccfee]
    - @xpert-ai/contracts@3.44.5
    - @xpert-ai/desktop-protocol@0.5.19
    - @xpert-ai/plugin-sdk@3.44.5
    - @xpert-ai/server-core@3.44.5
    - @xpert-ai/server-auth@3.44.5
    - @xpert-ai/server-common@3.44.5
    - @xpert-ai/server-config@3.44.5

## 3.44.4

### Patch Changes

- ce12b68: Expose manual project creation and installed application teams through authenticated AI project routes. Keep the dialog in ChatKit and use the existing Web and Desktop Workbench command only to reopen the originating view after creation.
- e70ee1f: Upgrade the ChatKit packages to 0.35.0 for Workbench view starters, clearer
  project-view access failures, backend error details and active-run controls.
- 60ee9d3: Restore shared connector actions for Views that explicitly declare them. The host limits access to the current Assistant's enabled connectors and allows invocation only during a named View action.
- Updated dependencies [ce12b68]
- Updated dependencies [e70ee1f]
- Updated dependencies [c58c23a]
    - @xpert-ai/contracts@3.44.4
    - @xpert-ai/server-core@3.44.4
    - @xpert-ai/desktop-protocol@0.5.18
    - @xpert-ai/plugin-sdk@3.44.4
    - @xpert-ai/server-auth@3.44.4
    - @xpert-ai/server-common@3.44.4
    - @xpert-ai/server-config@3.44.4

## 3.44.3

### Patch Changes

- 396bb3c: Open Sharing & access from assistant menus in Cloud and Desktop. Review inherited access and save member and group grants independently of draft publication using the same editor as organization apps. Workspace managers can share experts with active members without joining the organization directory. Explicitly suspended memberships remain blocked, and permission denials are shown separately from loading failures.

    Manage web app access, DingTalk, previews, QR codes, embeds, the API and scoped keys from the same assistant settings view. Duplicate assistants and export or replace saved drafts with revision checks, independently of publication.

- 90b8118: Upgrade the ChatKit packages to 0.34.0 for Workbench URL starters, permissioned
  terminal navigation and live subagent transcript updates. Include the new
  conversation recovery and project access behavior in the application images.
- Updated dependencies [90b8118]
    - @xpert-ai/contracts@3.44.3
    - @xpert-ai/desktop-protocol@0.5.17
    - @xpert-ai/plugin-sdk@3.44.3
    - @xpert-ai/server-core@3.44.3
    - @xpert-ai/server-auth@3.44.3
    - @xpert-ai/server-common@3.44.3
    - @xpert-ai/server-config@3.44.3

## 3.44.2

### Patch Changes

- 79f7646: Protect pending decisions during chat admission and acknowledge trusted background events in the thread admission transaction.
- b8223da: Upgrade ChatKit UI and types to 0.33.1. Match plan approvals to their tool calls,
  keep Workbench recovery available after project access is denied, and refresh
  stale widgets without interrupting an active reply.
- f18bbf2: Authorize public assistant Workbench views and read actions against a linked public project. Require system plugin declarations and published features, then recheck project access before returning data.
- Updated dependencies [b8223da]
- Updated dependencies [f18bbf2]
    - @xpert-ai/contracts@3.44.2
    - @xpert-ai/server-core@3.44.2
    - @xpert-ai/desktop-protocol@0.5.16
    - @xpert-ai/plugin-sdk@3.44.2
    - @xpert-ai/server-auth@3.44.2
    - @xpert-ai/server-common@3.44.2
    - @xpert-ai/server-config@3.44.2

## 3.44.1

### Patch Changes

- bbb1179: Show remaining usage in the sidebar, support membership purchases on Pro servers, and manage personal model provider connections in Desktop. View platform-managed plan connections, included models and their availability alongside personal connections. SchemaForm can retain or replace stored keys. Private connection edits keep saved keys on the server and require new keys when the destination changes.
- 84c4161: Upgrade the shared ChatKit packages to 0.33.0. Users can follow the assistant's
  default model and preview project setup before creation. Deploy the matching
  project APIs and enable the Office preview views for document previews.
- 9865f01: Declare application system integrations, configure knowledgebase parsers during setup, and add workspace permissions, member lookup, and `workspaces` volume catalog support to plugin runtime capabilities.
- Updated dependencies [bbb1179]
- Updated dependencies [84c4161]
- Updated dependencies [9865f01]
    - @xpert-ai/shadcn-ui@0.3.0
    - @xpert-ai/contracts@3.44.1
    - @xpert-ai/plugin-sdk@3.44.1
    - @xpert-ai/desktop-protocol@0.5.15
    - @xpert-ai/server-core@3.44.1
    - @xpert-ai/server-auth@3.44.1
    - @xpert-ai/server-common@3.44.1
    - @xpert-ai/server-config@3.44.1

## 3.44.0

### Minor Changes

- 22505da: Support fixed, read-only project snapshots and conditional replacement of Artifact shares. Project managers control publication and revocation while visitors can only view the released PNG.
- bfe33bc: Add a dedicated ResourceCard Action Gateway and plugin handler registry. Resolve persisted personal and group cards before executing declarations, protect human review confirmation with single-use grants, and persist encrypted, idempotent receipts. Remove the group-specific card routes. Widget actions and Workbench view actions keep separate boundaries.

    Roll out the matching ChatKit types, UI and client SDK together. Run the schema gate before enabling the API. Deploy action providers only after the new host is active.

### Patch Changes

- edd5e08: Update the shared ChatKit packages to 0.32.0. Workbench now retains drafts and
  selections when views reopen and offers recovery for stalled conversations.
  Resource cards can use the server action gateway to refresh, quote, review and
  confirm actions. Deploy the matching API with Cloud to enable these actions.
- d776f81: Show featured applications and filterable official and community listings in Explore. Load lightweight application cards and let authorized organization administrators confirm plugin installation before configuring an application.
- 3eedbd7: Reduce organization setup response sizes by omitting application screenshots. Validate saved progress against visible applications without loading marketplace data or checking plugin health. Completion still verifies plugin and application readiness.
- Updated dependencies [edd5e08]
- Updated dependencies [d776f81]
- Updated dependencies [3eedbd7]
- Updated dependencies [22505da]
- Updated dependencies [bfe33bc]
- Updated dependencies [6472f58]
    - @xpert-ai/contracts@3.44.0
    - @xpert-ai/server-core@3.44.0
    - @xpert-ai/plugin-sdk@3.44.0
    - @xpert-ai/desktop-protocol@0.5.14
    - @xpert-ai/server-auth@3.44.0
    - @xpert-ai/server-common@3.44.0
    - @xpert-ai/server-config@3.44.0

## 3.43.1

### Patch Changes

- 5088357: Upgrade the ChatKit packages to 0.31 and require ChatKit UI 0.31.2 or later
  in the 0.31 series. This release adds a floating conversation in fullscreen
  Workbench, supports Markdown in clarification questions and restores file path
  tooltips when keyboard focus returns quickly. It also prevents duplicate user
  messages after a refresh and keeps narrow-screen Workbench drawers open
  while users interact with menus.

    Deploy the API that returns `allowedActions` in Assistant runtime capabilities
    before updating Cloud. ChatKit checks `sandbox.service.read` before requesting
    services and `sandbox.service.stop` before stopping one. Missing grants disable
    sandbox controls while chat remains available.

- 2d92230: Expose the shared `ConnectorActionsApi` (`platform.connector.actions`) capability with `listActions`, `invoke`, and `forAssistant` so application plugins can invoke authorized shared connector actions without receiving plaintext credentials. Add provider-agnostic action error classification, binding identity checks, application-level shared connector setup, and shared connector credential form helpers.
- 025319a: Allow ordinary conversations to request Markdown question cards with options and free answers. Validate responses against the original request and retain clarification semantics independently of Plan Mode.
- 5eef8a0: Unify the project task list and tree in Tasks, with hierarchy and flat grouping options. Remove the Files tab from Web and Bosi project navigation, keep existing Web file links working, and load project Library views and editors in Bosi.
- be1e300: Migrate built-in tool categories, middleware metadata, view entries, execution/task cards and file-processing tool icons to Hugeicons Free Stroke Rounded SVGs, including desktop-operation emoji and timer font fallbacks. Preserve the existing SVG contracts, inherit the host foreground and render knowledge toolbar action icons. Keep brand assets unchanged.
- be1e300: Complete Hugeicons Free Stroke Rounded migration across Cloud business pages, dynamic navigation, shared Formly controls, file-type glyphs, Desktop, shared React controls and built-in remote views. Preserve icon direction, loading/selection/copy feedback, inherited foreground and accessible labels. Keep brand/plugin assets, avatars, specialized diagrams and ChatKit-JS unchanged, with legacy caller-provided icon interfaces still supported.
- be1e300: Complete Hugeicons Free Stroke Rounded migration for dynamic feature, file, slash-command and skill icons, feature defaults and built-in automation templates. Preserve custom template icons and normalize existing built-in template names on load. Keep toolset icon assets, including Email and Planning, unchanged.
- Updated dependencies [3693b29]
- Updated dependencies [5088357]
- Updated dependencies [2d92230]
- Updated dependencies [be1e300]
- Updated dependencies [be1e300]
    - @xpert-ai/contracts@3.43.1
    - @xpert-ai/plugin-sdk@3.43.1
    - @xpert-ai/shadcn-ui@0.2.5
    - @xpert-ai/server-core@3.43.1
    - @xpert-ai/desktop-protocol@0.5.13
    - @xpert-ai/server-auth@3.43.1
    - @xpert-ai/server-common@3.43.1
    - @xpert-ai/server-config@3.43.1

## 3.43.0

### Minor Changes

- e82a6fa: Distinguish a definitive pre-launch rejection from an unknown process result. Preserve generation-bound cancellation evidence, seal unstarted process identities against replay, and retain ordinary managed-service restart behavior.
- 7ae3225: Wire invocation-scoped sandbox process and file access through the runtime factory. Revalidate the persisted caller, enabled workspace binding, execution identity and Project access for each operation; keep credentials transient and require explicit sandbox deployment for preparation and first launch.

    Reserve a process before checkpointing and launching it once. Repeated starts observe the original reservation, and observation, cancellation and file access never create a replacement environment or require the latest launch deployment. Enforce bounded commands and files, receipt ownership, safe relative paths and Project file compare-and-swap writes.

    Sandbox declarations no longer allocate a host process workspace. This change adds no account storage, plugin-specific behavior or database schema changes; independent plugin background operations are separate.

- 292a6e0: Connect existing sandbox environments after host process loss without creating or replaying them. Preserve tenant, environment and conversation cache identity and restore workspace and storage-policy adapters. Older providers remain cache-only when they do not implement passive discovery.

    Wire the NsJail host to explicit process startup and bounded process-private files. Check Runner capabilities, validate attachment ownership and file responses, preserve create-only/CAS writes, and keep log reads, cancellation and private-file operations out of runtime recreation. Enforced storage budgets continue to reject unsupported unbounded sessions and private-file writes.

    Return a stable private_attachment_unavailable error code from the Runner. Treat release as idempotent only for confirmed absence of the original runtime or attachment; preserve unrelated 404, authorization and transport failures. Account, Coding and workflow logic remain outside this adapter.

- e82a6fa: Return persisted Project Pipeline error and end events to the initiating Assistant conversation, independently notify the initiating account, and expose authorized read/present tools for committed output references. Background delivery shares existing thread admission, preserves user stops and credential audiences, and reconciles durable execution identities without replaying uncertain turns.

    Centralize cumulative user-notification protocol profiles and client preference order in a shared contract. Use versioned names across the server, Web and Desktop; preserve existing wire profiles and notification behavior while adding v4 pipeline events. Replace feature-named Accept exports with USER_NOTIFICATION_ACCEPT_V1 through USER_NOTIFICATION_ACCEPT_V4 and the current USER_NOTIFICATION_ACCEPT default.

- fd30d53: Add trusted installed-plugin background operations using existing sandbox managed services. Revalidate user and installation ownership, preserve original process receipts, atomically claim each launch before checkpointing, and reconnect for observation and cancellation without replay. Private files remain an independent optional provider capability.

    Allow managed-service conversation references to be null for independent operations; preserve ordinary conversation behavior and reject absent conversation parameters before ORM access. The existing ordinary-table synchronization relaxes the constraint without changing ownership or conversation cascades.

    Isolate plugin-operation workspaces, apply user storage budgets, and block anonymous access to the new subtree, including symlink targets. Account storage, login protocols and Coding business logic remain in plugins.

- 7a256e3: Extract the ChatKit file browser into a platform-owned Workbench View shared by Project and Agent hosts. Replace duplicate project file panels with the iframe entry and retain domain authorization, bounded file transfer, managed project content, and extensible volume bindings. ChatKit source remains unchanged.

    Unify Web project navigation around the shared Files view and four overview metrics: tasks, project experts, project conversations, and automations. Preserve existing asset records and legacy asset links through a redirect.

### Patch Changes

- 3556a2f: Expose optional owner-authorized analytics definition sharing through the existing authoring capability. Validate exact references and atomically update a bounded batch of organization visibility grants with revision checks, preserving immutable versions and upstream permissions.
- 0b5df06: Recover attributable execution activity from persisted tool, reply and checkpoint timestamps. Apply the same observed time window to execution lists, pagination, groups and summaries, preserving unknown endpoints and stored execution statuses. Show record counts with detail navigation and locate records at their real timeline positions.

    Batch checkpoint ownership and message ancestry checks, and reuse prepared activity facts within list, conversation and anomaly requests to avoid repeated evidence reads.

- 57f46b4: Load Coding Project through explicit plugin installation instead of bundling and registering it by default. Preserve its package identity and saved configuration; deployments using Coding Project must install the external plugin before upgrading.

    Apply Project task skill prerequisites by implementation purpose across Runtime Providers, and distinguish implementation capability failures from unsupported review modes in recoverable tool results.

- 943a339: Restore retained nodes and attributed executions when viewing a prior platform-managed Pipeline round. Keep historical actions read-only, current-round and provider filters unchanged, and excluded or removed nodes hidden.
- b6a7e1e: Add optional passive admission inspection for invocations without a startup receipt. Authorize the original target and resolve the pinned provider; inspect only when no handle or reported outcome exists and the startup lease is absent or expired. The inspection context exposes identity and capability availability without launch or checkpoint authority.

    Accept only invocation-bound provider evidence of failed or cancelled admission, including the original attempt target for version 2 completion. Save against the exact inspected revision so a concurrent checkpoint or lease renewal invalidates stale proof. Providers without proof retain the existing unresolved behavior; no task replay, storage schema or HTTP API is added.

- e4673a3: Add an optional assistantId filter to ProjectAccessApi.listReadable. Apply existing actor access and Assistant binding policies in bulk while preserving unfiltered and archived-project behavior.

    Reduce Workbench loading time with deduplicated Assistant requests, smaller published Assistant queries and batched project authorization.

- e028a79: Keep Assistant skill identities stable when the first message creates a Project. Resolve source-qualified selections in Workspace conversations and preserve authorized legacy skill references in prompt workflows.
- Updated dependencies [3556a2f]
- Updated dependencies [e82a6fa]
- Updated dependencies [33d8f2c]
- Updated dependencies [b6a7e1e]
- Updated dependencies [e82a6fa]
- Updated dependencies [fd30d53]
- Updated dependencies [e4673a3]
- Updated dependencies [3b5785c]
- Updated dependencies [7a256e3]
    - @xpert-ai/plugin-sdk@3.43.0
    - @xpert-ai/contracts@3.43.0
    - @xpert-ai/server-core@3.43.0
    - @xpert-ai/desktop-protocol@0.5.12
    - @xpert-ai/server-auth@3.43.0
    - @xpert-ai/server-common@3.43.0
    - @xpert-ai/server-config@3.43.0

## 3.42.0

### Patch Changes

- 5934ee4: Configure declared Agent App pipelines during the existing Project creation lifecycle and record the correct personal or organization installation association. Reuse direct and managed Project provisioning; existing conversations and creation retries do not backfill missing application metadata or pipeline bindings. Preserve explicit configuration and human approval gates.
- 782db84: Expose scoped execution activity timestamps and a separate inactivity assessment without rewriting execution status. Record tool admission and captured reply-event times in existing receipts and display snapshot JSON. Assess 15 minutes without activity events as no recent activity; new replies/events update the display and preserve one continuous execution span. Share semantic state colors and keep unavailable timestamps explicit.
- 782db84: Assess execution activity at sampling time independently of the timeline cutoff, preserving completed intervals and recovery after new activity. Batch scoped receipt and ancestry aggregation to avoid repeated scans, and open unlinked records by execution ID without broadening their query scope.
- 0cdb6f6: Separate task acceptance from implementation exit status. Let the responsible Assistant or authorized user assess retained work after a settled execution failure, while preserving permissions, evidence revisions and human approval gates. Expose execution termination and requested delivery context, clarify diagnostics, and align the task acceptance UI.
- Updated dependencies [67da3df]
- Updated dependencies [782db84]
- Updated dependencies [782db84]
- Updated dependencies [67da3df]
    - @xpert-ai/contracts@3.42.0
    - @xpert-ai/plugin-sdk@3.42.0
    - @xpert-ai/server-core@3.42.0
    - @xpert-ai/desktop-protocol@0.5.11
    - @xpert-ai/server-auth@3.42.0
    - @xpert-ai/server-common@3.42.0
    - @xpert-ai/server-config@3.42.0

## 3.41.0

### Minor Changes

- 16f203e: Add immutable skill-package foundations: extract allowlisted runtime files from exact Git commits, verify file and package digests, and store snapshots under the current tenant and organization. Extend the existing skill-source provider contract with optional version-control operations, reusing its scoped registry and plugin lifecycle for skill evolution. Compose the GitHub transport into the existing GitHub source provider and add a Gitea source with self-hosted HTTP(S) configuration, discovery, installation, immutable reads, idempotent candidate/PR creation and merge verification; sources without the extension retain their discovery and installation behavior. Check capabilities before candidate writes, preserve ancestry and executable modes, and verify reviewed heads and merge provenance. Normalize legacy GitHub candidate receipts into repository-scoped change request references. Governance registration, publication and Project adoption are integrated in subsequent changes.
- f29265e: Register managed skills against exact Git packages using the existing source providers. Restrict registration to engineering Project managers, require independent reviewers with current membership, and expose an authorized skill catalog without placing source snapshots in Agent workareas.
- a6558af: Expose typed pipeline participants and business outcomes through the existing subject resolver. Keep historical responsibility facts distinct from current account metadata and hide configuration choices from read-only viewers.

    Add a shared command for HTTP and Workbench responsibility updates, scoped to the authorized Project and current round. Domain adapters retain responsibility for eligibility, revisions, idempotency and audit records; configuring a participant does not execute work or grant approval.

- af11ccd: Show typed execution subjects, availability and responsibility sources in project pipeline lanes and node details. Keep human responsibility lanes visible, distinguish business outcomes from execution status, and retain readable identities when zooming.

    Let authorized managers configure pending human responsibilities and domain participant lists from the pipeline. Check draft scope and revision, preserve retry keys and distinguish accepted saves from refresh failures. Include English and Chinese UI and isolated browser regression coverage.

- c9a8248: Keep only the currently adopted skill package in each Project workarea. Store historical packages and execution references privately on the platform, preserve disabled state and local edits, and require a new execution after a version changes. Reuse mounted skill files without runtime copies and retain native read evidence for feedback validation.
- b12a64d: Allow business Project editors to adopt published skill packages without engineering Project membership. Add paginated personal feedback status, explicit adoption or deferral, and user verification backed by successful post-adoption execution evidence and exact loaded versions. Preserve current-only workareas, retry-safe adoption receipts, tenant and user isolation, and independent feedback outcomes.
- 7332a72: Bind skill engineering writes to the host Assistant conversation. Resolve active Project delivery work under the cancellation lock before skill mutations, reject stale tasks and phase or feedback mismatches, and record the producing operation on triage and candidate evidence. Preserve ordinary authorized conversations and prevent pipeline Assistant tasks from submitting their own evaluation work.
- e1ade8c: Register Assistant triage and candidate preparation adapters that collect completion evidence only from their own persisted operations. Add platform-owned independent evaluation submission using the current Project delivery task and attempt, sharing cancellation fencing with Assistant writes. Recover the same preparing change after an enqueue failure without duplicating feedback links; approval, publication and adoption remain independently governed.
- 9c486a0: Resolve skill delivery responsibilities from canonical reviewers and the feedback submitter. Distinguish missing configuration from unavailable accounts, and allow authorized managers to assign separate review/publication owners for the current round or maintain the skill's reviewer list.

    Persist revision-checked, idempotent assignment changes with audit evidence. Recheck active human membership, independent-review eligibility and linked assignments when approving or publishing, without changing candidate versions or executing delivery work during configuration.

- d51de0e: Connect user-owned skill execution feedback to maintainer triage, provider-neutral Git candidates and Project delivery instances before evaluation. Preserve idempotent receipts, independent reviewer boundaries and immutable delivery evidence without exposing historical packages in Agent workareas. Use the platform default HTTP authentication and resolve delivery bindings through a read-only Project query.
- 01b977d: Register persistent managed-skill identities, immutable snapshot manifests, user feedback and adoption records, independent evaluation suites, and idempotent candidate-operation receipts in the platform schema. Store provider-neutral change requests while retaining nullable legacy GitHub columns. Use the existing schema-sync deployment path; governance APIs and delivery orchestration are integrated in subsequent changes.
- 07956d9: Submit skill candidates and feedback links atomically before dispatching Evolution evaluation. Execute immutable skill packages through the sandbox job contract under the independent evaluator's current identity, keeping expected answers private. Separate review and publication authority and publish only approved GitHub or Gitea packages whose merged bytes match the evaluated candidate, with idempotent receipts and explicit Project adoption.
- 59f270e: Allow an assigned independent reviewer with current engineering Project access to freeze private skill evaluation criteria through the default authenticated API. Serialize freezes with candidate edits, preserve immutable suites and idempotent receipts, and return the resulting revision without exposing inputs or expected answers in skill metadata or Agent workareas.
- 0539ac4: Expose the existing Workbench skill management capability for registration options, managed skill registration, and independent evaluation suite freezing. Select Git repositories by live Skill Source Provider capabilities, including GitHub and Gitea, and list active independent human reviewers including eligible Project owners. Reuse current governance authorization and the freeze command, validate plugin inputs, and return only the directory fields needed by the management UI.

### Patch Changes

- bf51047: Resolve Assistant context capacity from configured model metadata when it is not explicitly set on the Assistant. Reuse runtime capacity precedence without creating a model client or modifying published configuration, and expose the result consistently in Assistant detail and search responses.
- d291278: Preserve inherited Agent models during Assistant creation and import so later Assistant model changes take effect. Configure ClawXpert and its derived Bosi template to propagate terminal model retry failures through the existing execution and message error path.
- 79ead54: Compare prepared and published Assistant graphs consistently when persistence materializes a missing model reference as null, including graphs that mix existing and newly configured Agent models. Save a separate publication comparison hash before mutations while preserving exact draft and state fingerprints for concurrency checks and durable recovery.

    Resume confirmed publications without creating another version, retain legacy checkpoint comparisons, and refuse recovery when an old checkpoint cannot prove the published state matches its prepared release.

- 352a550: Add a removable skill usage and feedback capability for blank and application-provided Assistants, with prerequisite checks and collision-safe sandbox middleware composition.
- 91d7767: Load ClawXpert recommendations by configured plugin template ID and show cards while their workspace toolsets are checked.
- 8732e94: Use one standard SemVer matcher for Runtime and CLI profile compatibility, preserving exact installation and policy pins. Accept minimum-only and wildcard ranges, reject malformed declarations, and retain explicit prerelease admission. Codex declares >=0.159.2 for Runtime execution, native authentication, background transport and chat bridging without an implicit upper bound.
- 58d5f23: Derive the default CLI model gateway from the effective platform API configuration so configuration overrides retain their host, port, and path prefix.
- 4e3e8cf: Add visible-content pointer bounds that exclude image padding and preserve normalized coordinate endpoints. Allow tool image consumers to pass the named option `includeRecentImages: false` to project only the current image round without rewriting stored messages. Keep recent-image comparison enabled when the option is omitted or true, and retain existing artifact authorization and validation.
- dbfd113: Add an authorized file vector rebuild endpoint that preserves existing chunks and citation anchors. Scope new physical vector identifiers to their collection and reuse existing embedding metadata when rebuilding the same collection.

    Distinguish missing Embedding configuration, internal indexing failures and model invocation failures. Classify model HTTP failures using structured status fields, without matching response text or vendor-specific messages, and return localized recovery messages without exposing upstream response bodies to application users. Unrecognized failures do not imply an account billing problem; explicit platform quota failures retain their existing classification.

    Coordinate parsing, artifact replacement, indexing and deletion with a per-file PostgreSQL advisory lock across server processes. Conflicting operations return a structured conflict before model execution; different files remain concurrent. Keep the lock connection separate from the ORM pool, pass a live lease to nested indexing, and stop publishing after connection loss. Use stable collection/chunk metadata IDs with atomic upserts to make retries idempotent.

- cae41ca: Keep authorized settled Invocation receipts readable after an executor plugin changes, while retaining pinned strategies for active execution and control operations.
- a980047: Add an EmbeddingMigration notice and save confirmation to knowledgebase model settings when the model name changes. Provider-only changes persist the selected connection and reuse the existing index, with a dimension compatibility check. Keep saved migration targets out of unrelated settings updates and preserve the existing rebuild status and retry flow.
- 2d4cf18: Allow managed applications to select an existing model connection explicitly and configure an Agent vision fallback independently of knowledge-resource parsing. Apply these bindings during installation and explicit platform model adoption, preserve configured instance fallbacks during template refresh, and route explicit image requirements to a capable configured fallback before retrying the primary model.
- c6752ee: Allow managed application provisioning when an account has no active tenant membership but the membership access service grants personal-points access. Continue checking the beneficiary's access and configured model permissions before each application is initialized or updated.

    Allow authorized model-policy adoption for personal-points accounts when the active tenant default plan matches and the personal balance is positive. Use the existing transaction and preserve expired membership history, period snapshots, dates, and balances without issuing a new allowance.

- a980047: Add an operator endpoint to migrate managed knowledgebase embedding models using the deployed platform configuration and the beneficiary's current permissions. Require completed index promotion before adopting the new platform definition, and resume failed rebuilds only for the same pending target.

    Save knowledgebase settings after resource and domain authorization without requiring an additional authoring workspace grant.

    Select the exact configured embedding target, resolve shared libraries through persisted bindings to their owning installation, and validate the full deduplicated plan before starting rebuilds. Skip disabled applications and never-attempted first installations, retain recovery checks for incomplete attempts, and check retained indices when an installed application is re-enabled.

- 6f0d06b: Expose localized middleware tool titles in authoring previews and render them in Assistant settings and Studio. Preserve callable tool names and fall back to them when a display title is unavailable. Cover all skill engineering and feedback tool titles in both Chinese and English.
- faea56c: Retry workspace manifest scans when concurrent file changes interrupt inspection. If all three scans encounter a change, JSON requests return HTTP 409 and active streams emit an error event with status 409. Both responses carry the code `workspace_snapshot_unstable`, which the API client preserves.
- f07b892: Create organization default workspaces with organization sharing enabled, while preserving existing workspace visibility settings.
- 1ce56d9: Allow authenticated chat users to manage their own Assistant binding and preferences without Assistant authoring permission. Keep organization and tenant binding management behind existing authoring and administrative permissions, and preserve published Assistant access checks and user isolation.
- 6f0e85f: Project eligible human approvers from each pipeline gate's bound approval rule and policy without substituting the viewer or inferring historical participation from current memberships.
- 27cae56: Let middleware providers customize Assistant template portability through provider registration metadata in the existing strategy registry, keeping the runtime middleware interface independent of template policies. Providers validate reusable options, omit instance bindings and restore compatible local bindings during upgrades; registered middleware with empty options can be shared without a policy declaration, while non-empty options require explicit migration rules.

    Preserve required nodes and tool switches for skill engineering, skill feedback and sandbox files. Move connector binding and skill dependency rules to their owning providers. Keep legacy publications readable without installed plugins while checking provider availability and imported options before installation and upgrade.

- 21f17b1: Add scoped conversation trees and delegated execution history to Project views. Resolve exact execution navigation through current access checks, retain directory and pipeline presentation state, and keep delegated outcomes distinct from business acceptance.
- e6b8fc9: Show creator attribution and paginated Project conversations in the Assistant project directory, with scoped access checks and navigation that retains directory filters and expansion.
- 3acc924: Authorize pipeline configuration through current Project membership so owners and managers do not also need an organization-wide management grant. Preserve management-only configuration reads and writes, scoped catalog discovery, membership revocation, archived Project restrictions and tenant/organization isolation.
- f984f38: Show a localized message when concurrent workspace changes interrupt project skill synchronization. The message explains when to retry and is available in live sessions and conversation history.
- 2d38cd4: When a model invocation explicitly requires a tool call, reject missing, malformed or unselected calls, including mismatches with a named tool. Resolve both LangChain and native function tool names consistently. Keep static default responses from satisfying that requirement; retries and model fallbacks retain the selected tools and their requirements. Preserve caller-controlled streaming visibility and ordinary automatic tool selection. This validates returned tool calls, not successful execution or business outcomes.
- d60bde8: Deliver typed nonterminal runtime diagnostics to the original caller with separate durable claims, preserve group continuation ownership, and authorize control of one existing Project task execution.
- b774052: Connect the skill engineering runtime capability to governed operations and add recoverable Assistant delivery starts with preserved rework history.
- 89ff5dd: Keep uncertain cancellation observations visible without clearing the original host's stop intent. Open task execution cards by their invocation identity even when no activity was recorded. Reject invalid pipeline snapshots with per-run diagnostics while preserving the rest of the task graph.
- 5f055db: Support explicit one-time retirement of template recommendation IDs across locales, including existing synchronized installations. Exclude retired IDs from the bundled catalog baseline so synchronization does not restore them. Preserve customized details, categories, unrelated entries and template files; installed Assistants are unaffected.
- 9081e7d: Resolve the Assistant template module's circular skill repository dependency lazily so module initialization works when either module loads first. Cover both load orders and template skill synchronization dependency injection.

    Align the skill package name type with its shared contract and infer template bundle update payloads from their actual fields, avoiding excessive TypeORM type expansion while retaining the existing authorized update path and database schema.

- aa738b1: Honor the registered presentation download policy in token-shared Artifacts so opted-in dashboards can export generated files such as Excel workbooks. Keep downloads disabled for presentations without explicit permission and preserve the restriction on downloading raw Artifact content.
- 4fb8f50: Allow tools to declare localized action titles derived from participant-visible input. Retain the title across events for the same execution and tool call, including events with image attachments. Preserve existing title fallbacks when no valid action title is available; optional display callbacks do not grant access to private tool data or interrupt execution.
- 7e27b6a: Report the existing per-model-step image limit when a single tool returns too many valid image references, instead of incorrectly reporting that the images are unavailable. Keep strict reference validation, aggregate image limits across parallel tool results, and reject oversized batches before loading artifact records or image bytes.
- 139c671: Keep Assistant and Project files in their authorized volumes when selecting a runtime. Use the same backend acquisition path for runtime reuse, with template initialization and provider-specific path mapping independent of desktop availability.

    Extract invocation workspace preparation into a focused function and forward explicit environment identity to the sandbox provider.

    Keep independent file deliveries from a single tool call as separate receipts. Repeated delivery keys update the same receipt, and existing callers retain their original receipt identities.

- b2e3503: Default account storage quotas to observation mode (`XPERT_STORAGE_QUOTA_MODE=observe`); retain explicit `enforce` mode, authorization, run concurrency admission, and temporary-space limits.

    On compatible NsJail runners, execute generated file helpers without a whole-workspace quota snapshot in observe mode. Coordinate mutations with the host file API through a filesystem lease, publish file contents atomically, and retain the original jail identity for uploads. Read-only helpers do not take the mutation lease. Arbitrary shell commands retain the bounded transaction and coordinate with file helpers; older runners retain their existing path. Mutating helpers enforce a 32 MiB per-file safety ceiling independently of account storage, and failed creates no longer fall back to replacing uploads.

    Roll out the API/SDK and NsJail runner together to enable the independent file channel. This does not remove the legacy shell transaction's limits or make unsynchronized external filesystem writers transactional.

- Updated dependencies [91d7767]
- Updated dependencies [199a679]
- Updated dependencies [079c28f]
- Updated dependencies [8732e94]
- Updated dependencies [6993ed1]
- Updated dependencies [9671c8f]
- Updated dependencies [16f203e]
- Updated dependencies [a980047]
- Updated dependencies [2d4cf18]
- Updated dependencies [6f0d06b]
- Updated dependencies [a6558af]
- Updated dependencies [27cae56]
- Updated dependencies [21f17b1]
- Updated dependencies [423c5d7]
- Updated dependencies [d60bde8]
- Updated dependencies [4d266aa]
- Updated dependencies [07956d9]
- Updated dependencies [59f270e]
- Updated dependencies [4fb8f50]
- Updated dependencies [b2e3503]
    - @xpert-ai/contracts@3.41.0
    - @xpert-ai/plugin-sdk@3.41.0
    - @xpert-ai/cli-model-profiles@0.2.4
    - @xpert-ai/server-core@3.41.0
    - @xpert-ai/server-common@3.41.0
    - @xpert-ai/server-config@3.41.0
    - @xpert-ai/desktop-protocol@0.5.10
    - @xpert-ai/server-auth@3.41.0

## 3.40.0

### Minor Changes

- 7036731: Allow tool-owned public presentation policies to opt into validated immutable image attachments. Publish these references on normal tool lifecycle events without exposing private artifact payloads or image bytes.

    Keep cached presentation declarations scoped to the execution, call ID and tool name so reused call IDs cannot inherit another execution's image opt-in.

- 48df540: Add tool-owned activity and target declarations, bounded participant-visible tool events, and authorized immutable detail snapshots. Skill, Sandbox Files and Shell tools provide descriptive activity metadata without changing model results, skill usage records or existing Computer result components.

    Coordinate publication with the ChatKit shared protocol, Xpert SDK tool-detail API and ChatKit UI release.

- 05e4a0b: Support archiving and restoring side chats through authorized thread metadata updates. Delete a side chat and its message-edit branches atomically while preserving main and sibling conversation history, rejecting active threads and independent child branches. Add localized validation errors and HTTP, lineage, and PostgreSQL regression coverage.

### Patch Changes

- 9046284: Explain when an account can access an organization but has not joined it as a member. Preserve group authorization, show a clear sidebar notice with a refresh action, and pause automatic group-list retries until the user checks again.
- 3029b15: Use Bosi’s Back and Forward buttons to revisit conversations and project pipeline executions. Opening an execution selects its Assistant in the sidebar. Returning restores the source conversation, pipeline round and node.
- eaa6101: Upgrade ChatKit to 0.30.0 across Cloud, Bosi Desktop, server contracts and the
  draft plugin. Include semantic tool timelines and image previews, side-chat
  lifecycle menus and numbered titles, improved Workbench tabs and launcher,
  and stable hosted-session renewal. Keep workspace and all deployment locks
  aligned with the published packages.
- e39193c: Attach validated skill usage metadata to the existing read tool completion and hide legacy metadata-only skill cards without losing provenance. Preserve existing Computer/Dashboard categories and Widget, MCP, search, retriever and Canvas behavior.
- e4ac458: Allow platform-managed project pipelines to omit the run timeout or specify any positive safe integer in minutes, including approval periods longer than 30 days. Bindings with an explicit timeout retain their original deadline.

    Make the maximum number of business rounds optional. An omitted ceiling allows additional rounds and subsequent runs on the same instance. Explicit ceilings still apply cumulatively.

- 2e24728: Assign human pipeline gates to organization accounts, user groups, or project roles in Web and Bosi application settings. The platform resolves eligible accounts for personal notifications and verifies current membership before accepting a decision. Existing applications can retain their saved user assignments.
- 32a0ca0: Show pending human approvals first in the project pipeline node dialog. Approvers can review evidence and select an outcome before submitting their decision.

    Display evidence properties and arrays as nested lists, with formatted Markdown for summary and markdown fields in the approval and evidence views.

    Document the optional `summary` and `markdown` evidence fields on the plugin SDK's evidence resolver.

- ea023ea: Preserve registered tool titles, icons and activity declarations on failure events, including validation errors before a tool start event. Prefer the failing tool's public error declaration over inherited parent metadata, and keep display metadata scoped to the matching tool.
- Updated dependencies [9046284]
- Updated dependencies [eaa6101]
- Updated dependencies [e39193c]
- Updated dependencies [7036731]
- Updated dependencies [e4ac458]
- Updated dependencies [2e24728]
- Updated dependencies [58ff1b6]
- Updated dependencies [32a0ca0]
- Updated dependencies [48df540]
- Updated dependencies [05e4a0b]
    - @xpert-ai/contracts@3.40.0
    - @xpert-ai/plugin-sdk@3.40.0
    - @xpert-ai/server-core@3.40.0
    - @xpert-ai/desktop-protocol@0.5.9
    - @xpert-ai/server-auth@3.40.0
    - @xpert-ai/server-common@3.40.0
    - @xpert-ai/server-config@3.40.0

## 3.39.0

### Patch Changes

- aa27249: Prepare execution activity output files outside database transactions, then atomically commit activity rows and their source cursor after rechecking the captured checkpoint. Batch database reads and inserts, preserve idempotent updates and first sequence numbers, and freeze expired activity before reclaiming its private volume without holding a database connection during file I/O. Reclaim late output that recreates an expired volume, keep failed cleanup retryable, and preserve the original storage error.
- 8529cf0: Let Assistant capabilities declare existing workspace MCP connections by an opaque binding key and required enabled tools. Resolve authorized connections during setup, preview and installation, track graph ownership for disablement, and recompose saved selections before replacing an installed Assistant's base draft.
- 8b46342: Allow installed file editor plugins to open and save standalone Assistant files
  using the published Assistant's authorization and volume scope. Preserve file
  revision checks and keep download references bound to the authorized volume.
- 261e450: Upgrade ChatKit UI to 0.29.0 with Xpert SDK 0.30.0, retaining the compatible
  0.28.0 Angular, Web Component, shared runtime and type packages across Cloud,
  Bosi Desktop and server contracts. Route writable spreadsheet files to installed
  editor plugins and include follow-up recovery fixes, with consistent dependency
  versions across workspace and deployment locks.
- 372dfa6: Validate coding delivery materials through the delivery submission tool before review and again before sealing accepted evidence. Return repair guidance for incomplete exports and corrective tasks after premature acceptance. Preserve general task decision behavior.

    Restore installed immutable revisions of built-in system plugins during startup. Prevent duplicate implementation dispatches and repeated pending-result reads when durable delivery will resume the coordinator.

- 46a7976: Refresh execution-control capabilities independently from plugin business readiness and validate all registered control schemas from one fresh catalog query. Preserve capability expiry and fail closed when validation is unavailable. Check stable running invocations every five seconds while retaining fresh authorization on each observation and the existing cadence for observed control changes.
- fd1ddcd: Show ordinary tool inputs, results and errors in live chat and conversation history by default. Tools with a public presentation declaration continue to publish only their selected details.
- c00d8c1: Allow artifact types to opt authenticated share viewers into downloading generated files.
- 822a9c8: Let signed-in users and enterprise H5 users select an available published model and save their own preference across chat sessions.
- d7dedf1: Retry model budget admission up to three total attempts after PostgreSQL lock timeouts roll back the transaction. Recheck persisted work and budget on each attempt, retain the first lock failure when retries are exhausted, and leave business denials and uncertain connection outcomes unretried.
- 8295c71: Require an explicit runId for pipeline cancellation instead of expectedRevision. Pin the confirmation dialog to the observed run, preserve authorization and request idempotency, and report a historical run's terminal state without touching a newer run. API and UI consumers must update together; revision-only cancellation requests are rejected. Retry and next-round revision checks remain unchanged.
- 45dab3a: Let project permission guards enforce the current project ACL without a second tenant-wide management requirement. Preserve collection-level grants and authenticated project scope. Add fresh, bounded project catalog authorization that batches ordinary ownership and membership reads while retaining live Assistant principal binding checks and propagating incomplete authorization reads.
- 426a843: Preserve committed task receipts after partial batch creation and expose task hierarchy, current revisions and authorized review modes to coordinators. Distinguish missing reports from invalid references, stop repeated pending-report reads only when durable delivery targets the current conversation, and retain independent work and result resumption. Keep decision references consistent with transactional task state so completed tasks do not invite another acceptance or rework decision.
- 8bf6e68: Let public Assistant visitors use ChatKit with a visitor-scoped session and save their own model preference.
- 6a88a62: Defer new Runtime result continuations during process drain or module destruction while retaining durable, unstarted reservations for recovery. Preserve the original execution type on retry and paused-run resumption. Classify an unknown execution outcome as service unavailability instead of authorization denial, without automatically restarting an uncertain run.
- d15d7e6: Give new side chats independent titles with explicit default, generated and manual ownership. Seed a first-question label and optionally summarize the side question and reply using the Assistant's title model. Atomically preserve manual renames and completed titles; never overwrite the shared conversation or inherited graph title. Retain legacy labels whose ownership is unknown.
- 4c9e182: Expose workspace file views as a platform capability so installed editor views
  can open without requiring file tools in the Assistant's middleware.
- Updated dependencies [8529cf0]
- Updated dependencies [8b46342]
- Updated dependencies [261e450]
- Updated dependencies [46a7976]
- Updated dependencies [fd1ddcd]
- Updated dependencies [c00d8c1]
- Updated dependencies [8295c71]
- Updated dependencies [2cdc8e4]
- Updated dependencies [a3eb73d]
- Updated dependencies [426a843]
- Updated dependencies [8bf6e68]
- Updated dependencies [d15d7e6]
- Updated dependencies [4c9e182]
    - @xpert-ai/contracts@3.39.0
    - @xpert-ai/plugin-sdk@3.39.0
    - @xpert-ai/server-core@3.39.0
    - @xpert-ai/desktop-protocol@0.5.8
    - @xpert-ai/server-auth@3.39.0
    - @xpert-ai/server-common@3.39.0
    - @xpert-ai/server-config@3.39.0

## 3.38.1

### Patch Changes

- a98f2e2: Support organization-owned application setup, published role bindings, and in-place completion of existing installations.
- fdc02dc: Keep up to three verified recent tool images in a current image-inspection request so sequential reads can be compared. Bound history to the same user turn and twelve messages, prioritize current images, revalidate access and hashes, and keep pixels out of persistent checkpoints.
- Updated dependencies [338aa7c]
- Updated dependencies [a98f2e2]
- Updated dependencies [fdc02dc]
    - @xpert-ai/contracts@3.38.1
    - @xpert-ai/plugin-sdk@3.38.1
    - @xpert-ai/desktop-protocol@0.5.7
    - @xpert-ai/server-core@3.38.1
    - @xpert-ai/server-auth@3.38.1
    - @xpert-ai/server-common@3.38.1
    - @xpert-ai/server-config@3.38.1

## 3.38.0

### Patch Changes

- Updated dependencies [a6266ef]
- Updated dependencies [2a774c5]
    - @xpert-ai/plugin-sdk@3.38.0
    - @xpert-ai/server-core@3.38.0
    - @xpert-ai/server-auth@3.38.0
    - @xpert-ai/server-common@3.38.0
    - @xpert-ai/server-config@3.38.0
    - @xpert-ai/contracts@3.38.0
    - @xpert-ai/desktop-protocol@0.5.6

## 3.37.2

### Patch Changes

- 7426cdf: Rotate bounded thread-maintenance scans independently and isolate per-thread failures. Persist actual tool exit times and reconcile interrupted tool projections from matching execution receipts while retaining outputs and historical timing uncertainty.
- 14635d6: Align controlled Handoff producers and workers with admitted queue contracts. Persist fenced callback receipts and safe publication diagnostics, preserve uncertain outcomes without replay, and provide scoped evidence-based recovery for historical callbacks.
- Updated dependencies [ddeee0f]
- Updated dependencies [7426cdf]
- Updated dependencies [14635d6]
    - @xpert-ai/contracts@3.37.2
    - @xpert-ai/server-core@3.37.2
    - @xpert-ai/desktop-protocol@0.5.5
    - @xpert-ai/plugin-sdk@3.37.2
    - @xpert-ai/server-auth@3.37.2
    - @xpert-ai/server-common@3.37.2
    - @xpert-ai/server-config@3.37.2

## 3.37.1

### Patch Changes

- @xpert-ai/server-auth@3.37.1
- @xpert-ai/server-common@3.37.1
- @xpert-ai/server-config@3.37.1
- @xpert-ai/contracts@3.37.1
- @xpert-ai/plugin-sdk@3.37.1
- @xpert-ai/server-core@3.37.1
- @xpert-ai/desktop-protocol@0.5.4

## 3.37.0

### Minor Changes

- 50dd6cf: Let tools declare which inputs, outputs and errors conversation participants can see. Application users can see the registered tool name, icon and declared details without assistant configuration permissions. Live updates and conversation history use the same tool message, while the model receives the full tool result.

### Patch Changes

- 793e1f4: Carry declared Artifact icons and rendering families through catalog metadata so resource lists can display explicit type icons. Keep the shared icon schema composable while preserving required output fields in published declarations.
- c4ee3aa: Add explicit catalog refresh, indexed cursor reads and suppression-only path coverage for Spaces. Preserve live source authorization while bounding candidate reads and remove repeated Project checks within one page request. Validate persisted path metadata before using it to suppress duplicate files.
- Updated dependencies [f417c34]
- Updated dependencies [50dd6cf]
- Updated dependencies [793e1f4]
- Updated dependencies [c4ee3aa]
    - @xpert-ai/contracts@3.37.0
    - @xpert-ai/plugin-sdk@3.37.0
    - @xpert-ai/desktop-protocol@0.5.3
    - @xpert-ai/server-core@3.37.0
    - @xpert-ai/server-auth@3.37.0
    - @xpert-ai/server-common@3.37.0
    - @xpert-ai/server-config@3.37.0

## 3.36.0

### Minor Changes

- c051e4f: Add scoped Event Inbox sources, durable receipts, partitioned recovery, and binding controls.
- Add shared contracts and SDK support for operation-based collaboration, version-bound selections, authorized content transfer, provider-owned files, and isolated browser draft bindings. Keep domain persistence in the resource provider while reusing platform authorization and transport.

    Preserve source-issued certification and exact values in analysis evidence, add bounded query reuse with current permission and source checks, and support explicitly accepted group result delegation. Restrict project member responses to public identity fields.

    Adopt the published ChatKit and Workbench packages, integrate local draft storage in Cloud views, and expose approved tool calls to live MCP App views through the existing client-tool execution path.

    Allow native ARM64 browser-video builds with a digest-pinned multi-platform Playwright base while retaining the existing AMD64 child image. Document collaborative artifacts, Sheets, trusted data, deployment and recovery in English and Chinese.

- ab3a8ed: Show the sample count and paired baseline and candidate accuracy for provider-declared groups in the latest target replay. Customer intent routing includes independent order-tracking cases where the customer explicitly declines a refund.
- 4a9bad9: Allow ordinary task replies, structured runtime data and empty replies without requiring a report. Replace the unreleased coding-review envelopes with plain Markdown; report files and artifact delivery remain optional. Pin review result identity and digest in explicit coordinator decisions, use natural-language rework feedback, and recover report/artifact delivery without rerunning completed execution. Deploy the matching runtime plugin and host together; old result protocols and data formats are not supported.
- 4a288f9: Expose the Workbench iframe bridge at `@xpert-ai/plugin-sdk/remote-component` so independently built plugin views can request data and run actions in the active scope. Host appearance is passed to the view for rendering.

    Project owners and managers can review customer intent routing across conversations in Workbench, inspect the original turn, and retrieve the receipt for each decision.

### Patch Changes

- 6889e73: Pin confirmed invocation completion independently of result delivery recovery. Reduce repeated coding delivery context, clarify node execution statistics, and guide feedback-linked rework and evidence-based final reporting.

    Historical invocation snapshots without a confirmed completion timestamp leave runtime timing unavailable instead of deriving it from later metadata updates.

- aaff520: Fix production compilation of project task delivery recovery and decision replay against strict contract declarations while preserving runtime validation and authorization.
- Updated dependencies [c051e4f]
- Updated dependencies [6889e73]
- Updated dependencies
- Updated dependencies [ab3a8ed]
- Updated dependencies [4a9bad9]
- Updated dependencies [4a288f9]
    - @xpert-ai/contracts@3.36.0
    - @xpert-ai/plugin-sdk@3.36.0
    - @xpert-ai/server-core@3.36.0
    - @xpert-ai/desktop-protocol@0.5.2
    - @xpert-ai/server-auth@3.36.0
    - @xpert-ai/server-common@3.36.0
    - @xpert-ai/server-config@3.36.0

## 3.35.0

### Minor Changes

- 6b9b857: Add a host-owned Project Pipeline node for approved plugin archive installation. Capture exact human-gate input evidence, reauthorize the publisher on recovery, and keep bounded MCP test access separate from deployment.
- 5bfc27b: Allow signed-in Project managers to raise an existing Pipeline native-model token ceiling through an audited, revision-checked and idempotent management API. Preserve historical usage, unknown reservations, call limits and decisions, and apply the effective ceiling to admission and status reads. This budget covers host-native LLM requests with persisted Pipeline ancestry; it does not cover Computer CLI usage or unrelated coordinator continuations.
- eb44fd1: Share Project configuration between Cloud and Assistant Workbench through a portable view with scoped member, skill, connector and automation editors. Keep project access, configuration revisions and task run-as consent in the owning services, and launch OAuth using short-lived single-use browser tickets.

    Expose configuration operations through a View-independent ProjectConfigurationApi with trusted actor/project scope and concrete business methods. Keep View action parsing inside the independently registered configuration plugin module.

- 674b534: Add schema-defined, non-secret Project type configuration with scoped access, revision-checked updates, and a managed database migration. Expose the effective task duration within tenant execution limits and preserve configuration defaults separately from saved overrides.

### Patch Changes

- ef9e7a0: Establish the execution ownership lease before running an automatically delivered task result. Reject duplicate ownership without finalizing another process's execution, and preserve interrupted outcomes when a leased process disappears.
- c238eb6: Update the coordinated ChatKit packages for shared resource navigation, provider icons, editable prompt drafts, and Remote View OAuth popups. Align the workspace, API, Web and Desktop dependency locks with the published release.
- 7c65f33: Add the optional Scheduler Assistant capability. Users and agents can schedule a recurring difference check in the current branch, a selected accessible conversation, or a new chat on each run. The monitor retains its interval and difference history across runs.
- ef9e7a0: Keep coding CLI streams alive during long gaps without visible output by emitting
  empty Chat Completion deltas and sequenced Responses status events. Preserve real
  provider activity deadlines, usage accounting, cancellation and stream backpressure.
  Verify compatibility with pinned Qwen and Codex clients using offline providers.
- 1e59570: Separate ordinary execution duration from the tenant ceiling while preserving explicit legacy policies. Pin grants to a bounded requested duration, keep lease periods within that duration, and expose the remaining authorization lifetime for trusted launchers.
- d0bfbb4: Allow loaded native Tool Providers to be discovered, installed and listed from the scoped runtime registry without requiring a portable resource manifest. Preserve runtime registration versions and per-Agent selectors, require a valid plugin root for filesystem resources, and retain loaded-plugin scope and provider provenance checks.
- 90b9f29: Observe background LangGraph checkpoint rejections immediately while preserving the original failure for graph execution to report. Carry the pinned patch and matching locks through API, Web and Desktop dependency preparation.

    Backport only the rejection-observation fix from [langgraphjs#2969](https://github.com/langchain-ai/langgraphjs/pull/2969) to LangGraph 0.4.7. Track the deferred official-version migration and patch removal criteria in `patches/README.md`.

- 608ce5f: Track host-verified archive provenance separately from client source configuration. Serialize duplicate/replacement decisions under the plugin store lease, reuse matching immutable installations without reloading, and repair missing package directories from the same approved archive. Keep configuration edits separate and return installation targets without claiming runtime convergence.
- 2c0a3b7: Preserve the loaded artifact source on the first plugin configuration save. Save configuration in a short database transaction without overwriting installation identity, staged versions, restart flags or pending publication metadata, including concurrent first saves and installations.
- 4e56d50: Expose the existing validated Project task snapshot in Runtime context without reply routing, new permissions or environment-specific task dispatch. Runtime adapters can combine task purpose with the host runner receipt to provide workspace instructions. Clarify coordinator and Coding Runtime responsibilities in the cloud-coding skill to avoid nested CLI execution and untracked Shell fallback during delegated delivery.
- 3d6d022: Coordinate execution-review dispatch and explicit Project acceptance through host Runtime boundaries. Preserve pinned evidence, independent feedback, rework, revision checks and stopped-attempt checks. Hosts without an execution-review integration continue to reject admission, protocol creation and candidate verification; no environment-specific implementation or SDK capability is added.
- 1217745: Keep Project execution-review instructions and report protocol in the shared Project feature. Move review environment admission and candidate verification out of the invocation factory into a required host-internal adapter, preserving authorization order, fail-closed defaults and transaction boundaries.
- a668b9e: Expose bounded, localized review-report diagnostics in authorized task details and decision errors. Identify delivery shape, schema, pinned subject and evidence-order problems so Agents can correct report delivery without repeating business tests. Preserve existing acceptance, verdict, authorization and revision checks.
- 463f220: Include scoped direct-child summaries in Project Task reads so coordinating Assistants can inspect a task hierarchy without recursively loading execution results. Preserve existing project authorization and per-invocation result access checks.
- aed57d5: Clarify Project task delegation guidance for background result continuation, independent execution review, candidate-specific retries and explicit acceptance. Keep environment instructions in host adapters and document the Pro execution-review boundary without changing task schemas or runtime policies.
- b88fcae: Carry selected independent-review findings into explicitly authorized rework and preserve feedback across confirmed failed retries. Validate the saved decision, candidate evidence, invocation identity and completion before supplying historical context to fresh implementation and review attempts.
- d215b79: Coordinate independent evidence-review tasks with pinned implementation candidates, reusable review attempts, assigned reviewers, and explicit summary acceptance or rework. Preserve parent and child decision histories atomically and fence stale runtime observations without coupling shared task services to the Pro Computer verifier.

    Centralize review executor admission at the existing Runtime factory boundary and leave summary state under explicit coordination instead of copying individual child runtime states.

- 2293d4f: Show the latest review executor for bound independent-review tasks while retaining implementation identity for ordinary tasks. Use existing server-owned task bindings without adding public graph fields or changing acceptance status.
- f0b370e: Protect bound review tasks from generic hierarchy edits and completion, and require coordinated summaries to complete through their owning acceptance flow. Recheck persisted ownership under the project lock and preserve ordinary scheduling and task updates.
- 37cd956: Persist the existing Project Task review candidate binding in a nullable JSONB column and protect it from ordinary task mutations. Add an idempotent migration and deployment schema check; review dispatch and acceptance orchestration remain separate.
- dd0d45d: Populate execution-level review verdicts from settled, matching Invocation reports. Clear stale verdicts when the Invocation is unavailable or the report does not match its pinned candidate; preserve business acceptance as a separate decision.
- 1825b0f: Distinguish implementation, review and rework attempts in Project task views, showing validated review verdicts separately from runtime success. Preserve shared toast styling when notifications customize their close-button accessibility text.
- e761f0d: Allow Project Tasks to create summaries and children under an unfinished ordinary summary. Validate parent scope and ownership under the project lock while preserving the dedicated graph API for changes to existing relationships.
- db88c62: Renew invocation startup leases for up to ten minutes while the launch owner remains active. Pin each startup owner, preserve revision checks, and stop renewal after cancellation, ownership changes, expiry or persistence failure. Clear the startup fence when launch completes. Renew short leases before expiry while preserving the default heartbeat frequency.
- 8088254: Reject template skills without a plugin filesystem root while preserving native tool providers that do not require one. Organize template execution preparation under commands and handlers.
- bd53631: Add a host-only command for verified plugin archive installation and inspection, and enforce restart authorization inside the serialized installation decision.
- Updated dependencies [6b9b857]
- Updated dependencies [5bfc27b]
- Updated dependencies [f835d49]
- Updated dependencies [c238eb6]
- Updated dependencies [7c65f33]
- Updated dependencies [1e59570]
- Updated dependencies [608ce5f]
- Updated dependencies [2c0a3b7]
- Updated dependencies [eb44fd1]
- Updated dependencies [4e56d50]
- Updated dependencies [8a639bb]
- Updated dependencies [1825b0f]
- Updated dependencies [674b534]
- Updated dependencies [db88c62]
- Updated dependencies [b0ef7bf]
- Updated dependencies [f5b727d]
- Updated dependencies [bd53631]
    - @xpert-ai/plugin-sdk@3.35.0
    - @xpert-ai/contracts@3.35.0
    - @xpert-ai/server-core@3.35.0
    - @xpert-ai/cli-model-profiles@0.2.3
    - @xpert-ai/shadcn-ui@0.2.4
    - @xpert-ai/desktop-protocol@0.5.1
    - @xpert-ai/server-auth@3.35.0
    - @xpert-ai/server-common@3.35.0
    - @xpert-ai/server-config@3.35.0

## 3.34.0

### Minor Changes

- d06faed: Store existing Artifact content through the system FileStorage provider while preserving storage-agnostic logical references, protected local content, Artifact authorization and fixed versions. Read tenant storage settings from the SDK request context. Changing system storage configuration requires operator-managed data migration without changing file references.

    The internal Artifact byte storage implementation is beta and may change incompatibly. No new Workspace file API or public reference fields are introduced.

- 31fa495: Add atomic acceptance and group-scoped placement of published Artifact grants, with authenticated source-management and conversation-scoped list, read, query and removal endpoints. Reuse the Artifact library viewer while keeping group references out of ordinary Project catalogs and retaining legacy source authorization.

    Read integrity-checked fixed version bytes and revalidate grants, group membership, reference state and provider registration before releasing presentation results. Keep authoring Project identity separate from the group's runtime Project. Interactive queries require an explicit type allowlist and use the current viewer's data permissions; drafts, export and source file browsing are not exposed.

- 31fa495: Add the OS foundation for explicit cross-project use of a fixed published Artifact version by one group in the same organization. Source managers issue expiring read grants, group owners accept or remove them, and source managers can revoke them. Recheck group membership, the bound runtime Project, source status and resource policy on each authorized read; persist lifecycle and access audits.

    Artifact types must opt in to authenticated group use and can enforce resource-specific delegation policy. Grants do not confer source Project membership, data query permissions, draft access, editing, export, copying or onward sharing. Viewer/reference APIs and application integration follow in separate batches.

- 8d2caf2: Provide a host-owned conversation resource directory for current Project content and accepted references in the exact group audience. Add semantic type, origin and cursor filters to Resource Assistant discovery, and support authorized Project content navigation in group conversations. Revalidate runtime membership, project binding and reference grants without copying shared resources into Project catalogs.

    Reuse the canonical resource locator in group links and live navigation events. Normalize historical flat reference/content IDs when reading persisted messages, while new messages use only `resource.kind` and `resource.id`.

- 31fa495: Add metadata-only resource search and Workbench navigation tools, with accepted group references, requester-scoped live events, inert fallback entries and replay protection. Preserve source editing and data-query authorization boundaries.

    Keep group observer streams alive during execution by comparing persisted varchar thread IDs against UUID runtime bindings as text.

    Expose navigation through the optional Resource Assistant middleware. Respect configured nodes, runtime capability selections and per-tool preferences in both Project and group conversations; group adapters retain the exact admitted delivery and never fall back to Project-wide discovery.

    Offer Resource Assistant in Assistant creation and capability configuration, including quick creation. Enabling it composes the navigation middleware through the existing capability lifecycle, requires a tool-calling model, and preserves managed removal and manually configured nodes.

- 31fa495: Add explicit group analysis consent, exact published binding delegation, scoped resource query tools, execution audits and post-query/publication authorization checks. Keep existing read grants view-only and preserve upstream viewer data permissions.

    Resolve analytics from the existing Artifact Type registration and execute through Analytics Runtime independently of presentation providers. Share fixed-version content checks between viewing and analysis, retain domain parameter constraints, and keep group execution APIs internal to the host.

- 1c02f14: Automatically project allowlisted Widget, resource card and MCP App result snapshots into group transcripts. Publish from the runtime producer, reconcile on completion, preserve card-only results and deduplicate updates independently of final reply completion. Retain group analysis delivery checks and exclude private App sessions, raw tool steps and reasoning.

### Patch Changes

- 8b0af46: Allow Assistant execution identities to use the active embedding and rerank models of their published, accessible knowledge bindings while preserving model and resource authorization.
- 172929f: Add an opt-in Assistant capability that attaches the user-input middleware to the primary Agent. Capability changes use the existing graph composition and removal flow without adding a feature flag.
- 3c37f0f: Support native Windows PowerShell commands in Bosi with platform discovery, Windows working directories, per-command approval, and Job Object supervision for cancellation and descendant completion.
- 23d499f: Show authorized public group messages, participant filters and causal reply relationships in Conversation Map. Keep private Assistant execution records separately authorized and add a current-group message navigation target.

    Unify direct and group conversation map projections, typed relationships, paging and capability-driven shared views.

- f36d183: Use a dedicated direct creation path for group Projects while retaining application-managed provisioning. Recover interrupted content initialization without overwriting owner edits or Project classification, and reject entity-managed types, unavailable types and conflicting existing Projects from direct creation.

    Name the shared implementation `ensureProject` in `project-provisioning.ts`. Clarify that an `updated` result includes initialization recovery for an existing Project and does not necessarily indicate metadata changes.

- 899143e: Allow Project binding after a group Assistant's first attempt failed without accepting input. Require an empty runtime with finalized failed receipts and failed executions, reject active work or existing Project bindings, and preserve the original failure records.
- 591a751: Limit group Composer Project type choices to the Assistant's configured type. Derive group Project creation and binding validation from the primary Assistant, reject mismatched types, and retain general Project compatibility for Assistants and legacy Projects without an explicit type.
- 0e41849: Keep group Projects independent by default and require explicit consent to reuse a Project used by another group. Filter discovery by usage, primary Assistant type and Project management rights before pagination; serialize cross-group binding attempts and require Composer selections to use the group binding flow.
- d3523eb: Reject group sends that target Assistants requiring an unbound Project before persisting messages or delivery receipts. Return a typed `GROUP_PROJECT_REQUIRED` error with the affected participant IDs, while preserving accepted-message retries and allowing the original request after Project binding.
- 5a923a8: Keep a delegated group request open until the calling Assistant has consumed the member replies. Distinguish queued replies and pending steer inputs from consumed replies so an early continuation does not complete the parent request or suppress the eventual final answer.
- e31bdce: Distinguish partial and final group replies with an explicit replyStage. Only a committed final tool reply completes the sender's answer and suppresses the last automatic answer for the same request. Preserve progress, collaboration, retries and legacy final-reply semantics.
- e161541: Improve Project task execution tooltips with separate task, provider, status, and timing rows, bounded error details, and wrapping for narrow views.
- 6f25697: Show Project task errors as dismissible bottom-right notifications with a refresh action. Repeated identical errors stay dismissed and no longer shift the task view layout.
- 2871e90: Run workflow JavaScript Code nodes in short-lived QuickJS/WASM child processes with execution timeouts and cancellation. Source installations on Node 24 no longer need to compile isolated-vm.
- 58f86f3: Allow resource type providers to declare public icons and carry them into authorized group resource navigation cards. Keep legacy links compatible and retain live authorization when opening.
- fb7072b: Scope organization-owned connection deletion checks to their organization while retaining tenant-wide checks for tenant-owned connections. Traverse configuration JSON once against the collected model IDs instead of rescanning it for every saved model binding.
- 04954f6: Scope decorated Tool component keys to their owning plugin. Reject conflicting root-module provider declarations before Nest construction and report the failed plugin without blocking healthy platform traffic. Keep deployment convergence strict and preserve artifact identity, lease and recovery fences.
- 54f469b: Move ordinary user-input and Plan Mode behavior into the configured middleware. Register a fixed tool schema and use existing runtime state for prompts and response validation, without extending the plugin SDK context or injecting question-specific middleware during subgraph construction. Plan Mode requires the user-input capability, and configuration and publication reject unsupported Agent connections.
- Updated dependencies [d06faed]
- Updated dependencies [31fa495]
- Updated dependencies [31fa495]
- Updated dependencies [3c37f0f]
- Updated dependencies [8d2caf2]
- Updated dependencies [31fa495]
- Updated dependencies [c827c30]
- Updated dependencies [fc9bd43]
- Updated dependencies [31fa495]
- Updated dependencies [23d499f]
- Updated dependencies [f36d183]
- Updated dependencies [1c02f14]
- Updated dependencies [591a751]
- Updated dependencies [0e41849]
- Updated dependencies [d3523eb]
- Updated dependencies [e31bdce]
- Updated dependencies [7e9e3db]
- Updated dependencies [6f25697]
- Updated dependencies [d500d54]
- Updated dependencies [58f86f3]
- Updated dependencies [8ba2e83]
- Updated dependencies [04954f6]
    - @xpert-ai/server-core@3.34.0
    - @xpert-ai/contracts@3.34.0
    - @xpert-ai/plugin-sdk@3.34.0
    - @xpert-ai/desktop-protocol@0.5.0
    - @xpert-ai/shadcn-ui@0.2.3
    - @xpert-ai/server-auth@3.34.0
    - @xpert-ai/server-common@3.34.0
    - @xpert-ai/server-config@3.34.0

## 3.33.1

### Patch Changes

- bf142ad: Allow an Assistant runtime credential to search knowledgebases bound to its published Assistant while preserving workspace authoring and content-resource permissions.
- d6ae139: Register the child execution of each legacy iteration item before its workflow tools start.
- d7bbbb0: Remember workspace pet visibility in the browser for each signed-in user and organization. Closing the pet turns off the personal switch and removes the workspace launcher. Members can turn it back on in their profile when the workspace assistant is available.
    - @xpert-ai/server-auth@3.33.1
    - @xpert-ai/server-common@3.33.1
    - @xpert-ai/server-config@3.33.1
    - @xpert-ai/contracts@3.33.1
    - @xpert-ai/plugin-sdk@3.33.1
    - @xpert-ai/server-core@3.33.1
    - @xpert-ai/desktop-protocol@0.4.9

## 3.33.0

### Patch Changes

- Updated dependencies [7e89657]
    - @xpert-ai/plugin-sdk@3.33.0
    - @xpert-ai/server-core@3.33.0
    - @xpert-ai/server-auth@3.33.0
    - @xpert-ai/server-common@3.33.0
    - @xpert-ai/server-config@3.33.0
    - @xpert-ai/contracts@3.33.0
    - @xpert-ai/desktop-protocol@0.4.8

## 3.32.0

### Minor Changes

- e7b2da6: Add user-group and direct-user business-area grants with consumer, publisher and domain administrator roles. Explain effective grant sources, apply live membership revocation, and authorize published Assistant consumption independently from workspace authoring.

### Patch Changes

- 56c6c5e: Clarify model connection disable counts with tenant-scoped reference details, distinct current resources, historical records and explicitly unresolved JSON/snapshot matches. Identify blocking default settings, preserve configurations and the existing disable prerequisite, and provide matching English and Chinese explanations.
- 087cc17: Preserve authenticated user provenance when dispatching knowledge pipelines so background workers restore current permissions before workspace authorization. Bind the marker to the initiating user and target scope while preserving Assistant and delegated credential boundaries, permission revocation and scoped task failure callbacks.
- 14fd3d6: Recover orphaned executions that remain stopping after their owner disappears without a graph-end receipt. Finalize the execution, message, task and conversation atomically only after ownership fencing and complete tool/child settlement evidence, preserving saved work and allowing the next user message without replaying actions.
- eef4692: Preserve installed Agent avatars when a refreshed template omits them, including recovery from an interrupted refresh. Keep explicit avatar clearing intact so prepared and published Assistant graphs remain consistent without changing model or resource bindings.
- c585460: Report local Sandbox Job runtimes as unavailable on non-Linux hosts, where the current supervisor cannot prove descendant exit. Reject controlled runtime creation before starting a process and direct users to a healthy Linux Runtime Provider. This prevents new unverifiable executions; it does not reclaim existing jobs with unknown exit state.
- 3d7604f: Translate the MCP task request failure message in the Simplified Chinese locale.
- Updated dependencies [a35bd1f]
- Updated dependencies [e7b2da6]
- Updated dependencies [56c6c5e]
    - @xpert-ai/contracts@3.32.0
    - @xpert-ai/plugin-sdk@3.32.0
    - @xpert-ai/server-core@3.32.0
    - @xpert-ai/desktop-protocol@0.4.7
    - @xpert-ai/server-auth@3.32.0
    - @xpert-ai/server-common@3.32.0
    - @xpert-ai/server-config@3.32.0

## 3.31.0

### Patch Changes

- 3f43604: Reuse each published Assistant's technical account for background execution. Keep Assistant identity and resource checks in server-ai while managed queues restore generic account identities. Preserve human configuration and approval permissions, existing View identity and audit mechanisms, and model access and billing boundaries.
- 3a4788e: Allow Assistant technical accounts to use their published classifier models, enabled Agent fallback models and the team model inherited by classifiers. Keep draft-only models, disabled fallbacks and unrelated provider or model types unauthorized.
- 657e608: Check runtime template dependencies through the published Assistant access policy so delegated assistants can run without requiring file-management permissions. Preserve live access checks and explicit version requirements from older template metadata, while keeping authoring checks under file-access authorization.
- 7895e19: Keep saved embedding targets visible independently of active vector indices. Enforce model batch limits at the host boundary, expose rebuild errors and batch correction in the current knowledge settings dialog, and retry the saved target without replacing active vectors before success. Protect rebuild state from configuration readback and cover failure, refresh, retry and stale-task isolation with nonempty embedding inputs.
- 7302333: Restore plugin browsing and organization-scoped management for authorized authors. Validate organization access and uninstall targets while preserving system, tenant, marketplace administration and restart restrictions. Scope plugin convergence reads to the requesting organization and avoid displaying a zero installed count when loading fails.
- Updated dependencies [6561b42]
- Updated dependencies [3f43604]
- Updated dependencies [8643de1]
- Updated dependencies [7895e19]
- Updated dependencies [c8748ab]
- Updated dependencies [7302333]
- Updated dependencies [9a9127b]
- Updated dependencies [9a9127b]
    - @xpert-ai/plugin-sdk@3.31.0
    - @xpert-ai/contracts@3.31.0
    - @xpert-ai/server-core@3.31.0
    - @xpert-ai/server-config@3.31.0
    - @xpert-ai/desktop-protocol@0.4.6
    - @xpert-ai/server-auth@3.31.0
    - @xpert-ai/server-common@3.31.0

## 3.30.2

### Patch Changes

- 0914ec7: Restore current execution permissions for scheduled tasks, conversation summaries, invocation recovery, group deliveries, runtime messages, content repair and application recovery. Keep managed queue delegation and Assistant audiences separate from human identity restoration.
- 389dfb9: Share the complete, credential-free user projection across HTTP authentication, organization access and background execution. Preserve JWT permission ceilings, centralize CQRS startup readiness and enforce reviewed context adapters with staged AST checks and CI regression suites. Guard unchanged-model rebuild cleanup with the same transactional claim as new rebuilds.
- 7c7788b: Restore current scoped execution identities centrally for knowledge workers. Record embedding rebuild failures independently of revoked business permissions, guard state changes by task revision, and provide authorized recovery and retry while retaining active vectors.
- 8f70f91: Allow users to read parameter rules for models in their authorized catalog without provider-management permission. Use the scoped lookup for model switching, parameter editing and account model details while preserving provider credential and mutation permissions.
- 6296d57: Allow administrators to delete disabled model connections after clearing current business references. Recheck scope, permission and dependencies on deletion, purge connection credentials and custom models, preserve historical usage and identity, and prevent restoring deleted connections.
- 60f3213: Revalidate current conversation contribution access when processing feedback summaries, preserving authorized Project collaborators while rejecting revoked access and mismatched queue scopes.
- Updated dependencies [0914ec7]
- Updated dependencies [389dfb9]
- Updated dependencies [7c7788b]
- Updated dependencies [6296d57]
    - @xpert-ai/server-core@3.30.2
    - @xpert-ai/contracts@3.30.2
    - @xpert-ai/desktop-protocol@0.4.5
    - @xpert-ai/plugin-sdk@3.30.2
    - @xpert-ai/server-auth@3.30.2
    - @xpert-ai/server-common@3.30.2
    - @xpert-ai/server-config@3.30.2

## 3.30.1

### Patch Changes

- d798a82: Fill task responsibility from the executing Assistant automatically: use the selected group expert, or the current Assistant for an unassigned external Runtime task. Default creation to the current Assistant and commit dispatch assignment with the attempt while preserving revision and replay checks.

    Normalize historical group experts to their current Assistant identity for task responsibility while preserving the selected Runtime version.

- 7b7be77: Restore current role permissions for background result delivery and attached task control so authorized failed invocations can settle. Preserve safe authorization failure reasons without exposing exception payloads, and retain revocation and target access checks.
    - @xpert-ai/server-auth@3.30.1
    - @xpert-ai/server-common@3.30.1
    - @xpert-ai/server-config@3.30.1
    - @xpert-ai/contracts@3.30.1
    - @xpert-ai/plugin-sdk@3.30.1
    - @xpert-ai/server-core@3.30.1
    - @xpert-ai/desktop-protocol@0.4.4

## 3.30.0

### Minor Changes

- d573a89: Allow Analytics Definition owners to publish or revoke organization visibility for immutable script and declared-file snapshots. Keep private source restrictions in discovery and revalidate the current viewer's upstream access on execution.

    Support provider-opted-in repair of legacy Artifact file bindings when sharing, validating source identity, every saved payload and existing link policy while preserving ownership and versions. Report unavailable authenticated presentation support separately from missing or inaccessible content.

- 785f4db: Add a Growth tree view to Conversation Map for discussion forks, Agent delegation, and recorded tool activity, with tapered branches, a floating activity inspector, and centered canvas fitting. Unify map perspectives under one tab and add searchable project and conversation selectors with server-side pagination and cached scroll positions. Preserve authorization and historical snapshot boundaries, and provide English and Chinese feature guides.
- fa765b0: Manage model providers through named connections, typed model catalogs, compact configuration dialogs, and an inline plugin marketplace. Keep connection identity and model type visible in Assistant selection and membership configuration.

    Separate default model purposes from provider connections, add defaults for common media and retrieval model types, and migrate valid legacy defaults without changing credentials or existing Assistant bindings. Retain compatibility reads for unmigrated defaults.

    Add previewable, reversible bulk model replacement for editable Assistant drafts, and validate destination parameters when switching models so incompatible settings are not retained.

### Patch Changes

- 814ca7f: Synchronize persisted built-in templates using SHA-256 baselines. Update unmodified assets and merge catalog descriptors by locale and ID while preserving custom templates and local overrides. Add atomic writes, interrupted-update recovery, a shared initialization/export lock, and deployment guidance for legacy installations without hash history.
- d9c7530: Import CQRS in the manual retention module so its tenant scope guard can resolve CommandBus during API startup.
- 98c31e4: Export OpenAICompatibleEmbeddings for model plugins to reuse authoritative per-request usage callbacks. Preserve transport batching/retry behavior, capture provider usage before vectors discard it, and keep accounting callback failures outside the transport retry loop.
- f5eec71: Include authorized conversation metadata in thread reads and message counts in activity snapshots so ChatKit can reuse its history baseline. Reuse ChatKit's loaded context in the Cloud host instead of fetching messages again. Read task summaries without synchronous legacy backfill writes and cache unchanged message projections by caller and message revision while rechecking file relations.
- d7ce6da: Add explicit tenant integration grants for selected or all organizations, separated into configuration, invocation, and Assistant binding purposes. Enforce the same policy during discovery and runtime consumption without exposing credentials or widening management access.

    Provide tenant authorization controls, scope labels, and disabled unavailable selections in Cloud. Supply the persisted Assistant scope when publishing triggers, and expose usage-aware integration reads to plugins.

    Coordinate deployment with the WeCom plugin update for xpert-ai/xpert#1269. Apply the integration sharing schema through the normal schema-sync deployment gate; existing tenant integrations remain private until an administrator grants access.

- Updated dependencies [d573a89]
- Updated dependencies [785f4db]
- Updated dependencies [fa765b0]
- Updated dependencies [98c31e4]
- Updated dependencies [f5eec71]
- Updated dependencies [d7ce6da]
- Updated dependencies [96d24d3]
    - @xpert-ai/contracts@3.30.0
    - @xpert-ai/plugin-sdk@3.30.0
    - @xpert-ai/server-core@3.30.0
    - @xpert-ai/desktop-protocol@0.4.3
    - @xpert-ai/server-auth@3.30.0
    - @xpert-ai/server-common@3.30.0
    - @xpert-ai/server-config@3.30.0

## 3.29.1

### Patch Changes

- ccc040b: Disable Assistant maxConcurrency customization and omit it from LangGraph execution. Retain the deprecated type field for plugin and external-template compatibility, accepting it without errors and silently ignoring it. Remove it from built-in templates and strip legacy values when saving drafts or publishing Assistants. Resolve approval tool calls by checkpoint identity across trailing tool results and repeated tool names, and distinguish unfinished work from approval stops.
- a870de9: Authorize managed model execution for the exact published channel Assistant while preserving the technical actor and resolving billing through existing ModelAccess rules. Freeze and revalidate the payer, aggregate payer-wide limits, preserve source ownership and usage attribution, and restore the scoped identity in background invocation recovery.

    Route conversation environment file access through a host-owned authorization policy. Keep ordinary isolated volumes and Project precedence, and deny shared group environments unless the installed host authorizes their live binding. The open-source platform remains independent of Computer and Docker implementations.

- a870de9: Allow channel plugins to supply stable chat source identifiers through the shared TChatFrom and RunSource contracts without adding each provider to the platform's literal list. Accept nonempty producer identifiers in handoff routing configuration while preserving exact source, tenant, and organization matching. Keep legacy source values and persisted conversation attribution unchanged, and let the agent chat dispatch contract inherit the shared source type. Existing channel plugins require no payload migration; new plugins need the updated contracts when compiling. Source attribution remains separate from execution identity and authorization.
- 1b736d9: Do not expose unresolved saved model references as selectable provider models after rename or deletion. Preserve historical selections for explicit reselection, show an unavailable-model warning, and prevent saving an unavailable default model. Existing model-access revocation semantics are unchanged.
- 1f1c7b7: Explain unavailable plugin marketplace details without assuming that a package is nonexistent or private. Preserve structured lookup errors, localize access and availability guidance in English and Chinese, and offer retry for transient failures while keeping navigation back to the marketplace available.
- 5449238: Reset generation parameters when changing model identities while retaining client retries and same-model overrides. Preserve numeric input drafts and commit edits before saving. Persist explicitly cleared optional parameters without restoring defaults or sending them in provider requests, including ModelExecution snapshots and native protocols.
- Updated dependencies [ccc040b]
- Updated dependencies [a870de9]
- Updated dependencies [1f1c7b7]
- Updated dependencies [5449238]
    - @xpert-ai/contracts@3.29.1
    - @xpert-ai/plugin-sdk@3.29.1
    - @xpert-ai/server-core@3.29.1
    - @xpert-ai/desktop-protocol@0.4.2
    - @xpert-ai/server-auth@3.29.1
    - @xpert-ai/server-common@3.29.1
    - @xpert-ai/server-config@3.29.1

## 3.29.0

### Minor Changes

- 78cd9c0: Expose project Artifact references through Content Catalog and the Artifact Library capability. Add authenticated read-only viewing, pinned version selection, reusable sharing and explicit copy policy without creating shares during collection or viewing.

    Expose provider-owned localized Artifact type names in Spaces lists, cards and share management so shared conversations remain recognizable independently of the reference relationship.

- 78cd9c0: Add ArtifactTypeProvider contributions with loader-owned namespace, explicit installation binding, content validation, sharing restrictions, and snapshot or authenticated presentation modes. Persist typeBinding on Artifact and deny unbound or unavailable types without fallback. Reuse the existing Artifact runtime API and Presentation Provider protocol.

    Implement conversation snapshots as a built-in Artifact plugin, retaining the ChatKit read-only message UI and source authorization. Add an isolated anonymous snapshot viewer without a query channel; keep authenticated queries scoped to the current viewer and matching plugin installation. Remove the previous host-only source-policy contract. Existing experimental untyped records are not automatically converted.

- 4b07221: Add the built-in administrator execution-observability plugin with an expandable Assistant/conversation timeline and five read-only analysis tools. Reuse scoped existing execution and usage records, preserve unknown lifecycle phases and costs, and ship shared shadcn/Tailwind remote assets without new tables.
- 78cd9c0: Add revocable, expiring conversation text snapshots with organization membership checks, opt-in public links, a full-width Cloud viewer using ChatKit's read-only message list, preview validation, and bearer-token log protection. Project and group conversations cannot be exported. The shared renderer receives only authorized text and theme data, without live conversation credentials.

    Add a personal shared-links settings dialog with search, pagination, owner-only snapshot previews, and confirmed single/bulk revocation. Management excludes delegated Assistant credentials and preserves conversations and shares created after the reviewed cutoff.

    Persist conversation exports through existing Artifact containers, immutable ArtifactVersions and revocable ArtifactLinks. Reopening and copying reuse the stored URL. Enforce conversation source availability and export restrictions on shared Artifact content entrypoints, including raw URLs. No separate ConversationShare entity or token-recovery migration is introduced.

    Keep conversation rules in conversation-sharing as a built-in Artifact type plugin with Artifact-owned share queries. The conversation feature module registers its type and host view directly, without a separate built-in plugin aggregation module. Register through the SDK type protocol, persist the installation binding, and reject unavailable types without fallback. The former host-only source-policy interface is removed.

    Use the existing CLIENT_BASE_URL for share and management URLs, exposed through the shared clientBaseUrl bootstrap setting. Conversation sharing requires no feature-specific deployment configuration. Public sharing is available by default but still requires explicit owner confirmation; the default audience remains organization-only with a seven-day expiry.

### Patch Changes

- 4ee32d7: Allow all validated opaque content revisions to be persisted and isolate collaboration state encoding helpers.
- c4c344f: Build Artifact Library URLs from the effective frontend configuration so bootstrap overrides point users to the configured host.
- b459105: Preserve new messages sent after interrupted tool runs by checkpointing input identities and committing their consumption with model history. Keep new Send, checkpoint Resume/Retry, and tool/model loops distinct; preserve completed tool results and record unknown outcomes for missing results without rerunning old tools. Add graph-level regression coverage for interruption, repeated input text, recovery, middleware, and delegated input scope.
- 2e717f0: Allow provider-declared native Responses by default for delegated model execution so Codex retains configured reasoning effort instead of entering the limited Chat bridge. Preserve explicit tenant protocol restrictions and require a new execution for the updated protocol selection.
- 2aae0fa: Expand the catalog revision column in place before entity synchronization, preserving existing provider revisions during upgrades.
- Updated dependencies [78cd9c0]
- Updated dependencies [78cd9c0]
- Updated dependencies [4b07221]
- Updated dependencies [b459105]
- Updated dependencies [78cd9c0]
- Updated dependencies [3b03ad7]
    - @xpert-ai/plugin-sdk@3.29.0
    - @xpert-ai/contracts@3.29.0
    - @xpert-ai/server-core@3.29.0
    - @xpert-ai/shadcn-ui@0.2.2
    - @xpert-ai/server-config@3.29.0
    - @xpert-ai/server-common@3.29.0
    - @xpert-ai/desktop-protocol@0.4.1
    - @xpert-ai/server-auth@3.29.0

## 3.28.0

### Minor Changes

- f9b312a: Add a Project-scoped content catalog with explicit model and edit-protocol compatibility, editor preferences, safe source fallback and revision-bound search projections. Resolve stable catalog identities to authorized plugin selections, permit on-demand Project editor discovery independently of Assistant tools, and authorize Project-owned Artifact drafts through current member rights.

    Provide a reusable Assistant capability composition helper. Preserve unacknowledged and offline collaboration updates across reconnects, invalidate pre-archive CAS revisions on restore, and admit direct chat runs before persisting recovery checkpoints. Requires coordinated host, SDK, ChatKit and resource-plugin deployment.

    Keep failed collaboration projections retryable: reject failed queue attempts, recover stale durable checkpoints after restart, and replay only the latest active document state without requiring an open browser.

    Return explicit access/unavailability errors for stale client actions after a resource provider is uninstalled, while preserving authorized read-only source backups.

    Reuse the shared I18nObject contract for content type and implementation labels instead of introducing a separate mandatory bilingual shape.

    Persist credential-free, immutable create/copy intents and recover them after restart. Reconcile source projections and notify knowledge observers using current Project membership and Assistant access. Add revision-checked Artifact draft recycling that revokes shares atomically; restoring a draft never republishes previous links. Apply `20261026_content_operations.sql` before enabling the maintenance worker.

### Patch Changes

- 4995ec0: Publish the shared Computer Codex isolation-policy contract, launch-conflict and environment-unavailable errors, and matching metric events. Update bundled cloud-coding guidance and Codex profile revision 7 to inherit the host policy and distinguish model availability from command readiness.

    The managed Computer launcher, command preflight and seccomp changes are implemented and released by Xpert Pro; this shared-package update alone does not add those runtime capabilities to an OSS installation.

- 9585d4e: Persist compatibility chat output in Redis and scoped display snapshots so ChatKit can rejoin an active run. Establish the execution lease before graph execution and bind replay identifiers to the admitted conversation and run.
- 9585d4e: Resolve custom native model capabilities and credentials from the authorized provider model record. Pass the selected model's reasoning effort to Codex, accept namespaces containing only client-executed Responses tools, preserve budget callbacks across separate LangChain module copies, and report sanitized native transport diagnostics.
- 1c7c7dc: Preserve validated, non-secret Assistant model parameters through delegated execution grants and model construction. Apply supported request overrides before provider defaults, normalize output-token aliases, and retain host-owned retry and authorization controls. Map native protocol settings explicitly and reject incompatible parameters instead of silently dropping them.
- 6bf0f31: Add authenticated single-request View image previews with bounded WebP thumbnails, current resource and Assistant authorization on every read, versioned byte caching, and group runtime scope validation. Keep the existing grant routes for other file uses.
- 22025b3: Exclude unrelated deleted document records when moving a replacement at the same
  path. Preserve explicit document restores and folder restores using the document
  identities and epochs captured by the accepted deletion operation.
- 15e3ad0: Preserve durable MCP control delivery and checkpoint tool identity across replicas and input continuation. Keep task receipts separate from business output, complete official recovery migrations, and verify the full Assistant/Pipeline-to-Sandbox chain with independent processes and storage.

    Require actual AssistantTask settlement evidence before Pipeline cancellation completes, and register the control entities in the official schema catalog.

- 76656ca: Reduce thread capability read overhead by loading only the published graph and execution settings needed for recovery validation, without expanding workflow collection relations. Preserve runtime access checks, graph revision compatibility, and complete retry checkpoint validation.
- 7535029: Support automatic Agent runtime bindings across Computer, SDK, process and external service transports. Preserve existing execution protocols and interactive approvals while removing user profile/binding forms. Derive authorization from the current actor and Assistant, and resolve launch settings from installed strategies through a scoped capability, without a host runtime inventory. Old configuration is not migrated or reused.
- b21c640: Persist MCP execution ownership before sending work, redeliver original-generation control and retain settlement until handlers and attached work actually finish. Add a negotiated control receipt, unique task admission, non-replaying input continuation, and conversation pause/termination bridges. Include conservative migration for legacy tasks.
- 5d46f25: Preserve the authenticated ChatKit audience while dispatching an authorized external Assistant from a background task. Revalidate live access, scope delegation through stream subscription, and report the actual executor and startup error for task reconciliation.
- 22025b3: Fix downloads in the task results and coding execution views when the host returns
  authorized file bytes as a data URL. Download those bytes as an iframe-owned
  attachment, retain HTTP grant support and reject unsafe or malformed URLs.
- c08868e: Avoid repeated ancestor and execution scans during data-retention previews. Resolve protected checkpoint IDs once and reuse candidate eligibility for totals and the selected batch, preserving cleanup protections, scope matching, and execution-time rechecks.
- 8741bfe: Report old/new argument line counts and actual file additions/deletions after sandbox edits. Compute line differences in the existing sandbox process without Git or temporary files, with bounded comparison work for broad rewrites. Unchanged replacements succeed with a zero diff. Sequential batches retain per-edit feedback and partial progress; unavailable statistics never prevent editing.
- 47c4d17: Bind Sandbox jobs and host callbacks to durable execution generations. Redeliver original-target control, retain capacity until runtime and attached work actually settle, prevent implicit replay, and support explicit retries of settled generations. Add provider evidence and conservative legacy migration.
- a520041: Run registry plugin installation asynchronously with bounded execution and process-group cleanup. Serialize shared-store mutations across API replicas, validate legacy installations, publish complete artifacts and manifests atomically, and propagate staging failures before runtime activation. Keep admission deadlines and restart capacity checks intact; verify slow installations overlapping rolling restarts through readiness-aware ingress.
- 59d850d: Search each sidebar panel's own authorized business data, with independent queries, grouped results, pagination, loading/error states, and cancellation when the query, account, or organization changes. Cover Bosi automations and conversations, Assistant views and archived conversations, accessible projects/workspaces, plugins, configured model catalogs, MCP services/runtimes, evolution records, approvals and settings navigation. Open results at their matching business destination while preserving the existing Settings layout.

    Add validated, scoped conversation-title search before pagination; preserve owner, tenant, organization, Assistant, private-conversation and archive restrictions, and escape SQL wildcard characters.

    Apply literal, paginated search to evolution target names, learning summaries, candidate versions, evaluations and deployments; retain existing strategy, mechanism and organization restrictions.

- a724133: Expose a versioned public thread control view backed by durable execution evidence. Keep accepted cancellation pending until owned work settles, gate recovery/input actions, and whitelist public run-control fields.
- Updated dependencies [4995ec0]
- Updated dependencies [9585d4e]
- Updated dependencies [1c7c7dc]
- Updated dependencies [15e3ad0]
- Updated dependencies [7535029]
- Updated dependencies [b21c640]
- Updated dependencies [4820bf3]
- Updated dependencies [4a22aea]
- Updated dependencies [8741bfe]
- Updated dependencies [47c4d17]
- Updated dependencies [a520041]
- Updated dependencies [f9b312a]
- Updated dependencies [a724133]
    - @xpert-ai/contracts@3.28.0
    - @xpert-ai/cli-model-profiles@0.2.2
    - @xpert-ai/plugin-sdk@3.28.0
    - @xpert-ai/server-core@3.28.0
    - @xpert-ai/desktop-protocol@0.4.0
    - @xpert-ai/server-config@3.28.0
    - @xpert-ai/server-common@3.28.0
    - @xpert-ai/server-auth@3.28.0

## 3.27.0

### Patch Changes

- 52a3241: Let Assistant capability providers explicitly opt into parameter-free creation switches through supportsQuickCreation. Cloud discovers these options from the server instead of hardcoding Project management, so Spaces and future plugins can participate without bespoke UI. Preserve model authorization, existing capabilities and revision-checked composition; apply and save all selected capabilities before publication.
- 33313f8: Reduce project-task polling work with a scoped run-status endpoint that selects lifecycle fields and business outcomes without loading execution payloads. Limit task-graph execution queries to timing and status fields.

    Pause project-task refreshes while their Workbench view or browser tab is hidden and resume when visible. Deduplicate avatars by content version and omit assets already cached by the client, preserving task state, access checks, and retry behavior.

- 147683a: Preserve reasoning and cache token details in priced LLM receipts so Model Gateway can validate and settle reasoning-model calls. Keep usage with unavailable or inconsistent pricing pending settlement instead of treating it as a successful zero-point charge. Add regression coverage from the SDK callback through gateway validation and idempotent membership ledger settlement.
- 078e6fe: Allow trusted Artifact document hosts to opt into exact HTTPS origins for scripts, styles, fonts and images while preserving the offline default and blocking direct data requests, frames, workers and eval. Share resource checks between preview routing and the document CSP.

    Preserve safe analytics error codes, failure stages, retryability and localized repair guidance in both HTTP responses and Agent tool errors. Distinguish read-only SQL rejection, parameter binding failures and output contract mismatches without exposing private provider errors. Add browser isolation coverage and regression cases for parameterized Doris month filters.

- 1aac9eb: Preserve existing toolset bindings when refreshing Assistant templates in workspaces with multiple instances of the same provider. Validate the bound toolset against the current organization and workspace, while retaining ambiguity checks for new installations and rejecting unavailable bindings. Isolate toolset dependency inspection in a dedicated method.
- 19dcf40: Preserve thread activity SSE updates when Nest has already flushed response headers, while retaining sanitized diagnostics for failed reads.
- 240a5fe: Declare Project authorization as an explicit dependency of workspace file access,
  and preserve tenant-shared Assistants after the authenticated actor passes the
  published catalog authorization checks.
- de45823: Keep document source contracts browser-safe and include their transitive types in
  the isolated Cloud build. Register durable display snapshots and conversation
  revisions in the packaged SQL migration flow so clean databases initialize in
  dependency order and existing deployments receive the required fields.
- Updated dependencies [52a3241]
- Updated dependencies [147683a]
- Updated dependencies [d6efa08]
- Updated dependencies [078e6fe]
- Updated dependencies [c3509ee]
- Updated dependencies [de45823]
    - @xpert-ai/contracts@3.27.0
    - @xpert-ai/plugin-sdk@3.27.0
    - @xpert-ai/server-core@3.27.0
    - @xpert-ai/desktop-protocol@0.3.11
    - @xpert-ai/server-auth@3.27.0
    - @xpert-ai/server-common@3.27.0
    - @xpert-ai/server-config@3.27.0

## 3.26.2

### Patch Changes

- 2e052d5: Expose current-request platform permissions without role-administration access,
  preserving live grants, JWT permission ceilings and tenant/organization isolation.

    Support explicit authentication strategies on controllers and routes. The current
    permissions endpoint requires JWT, while unannotated routes retain the open-source
    server's JWT/Basic defaults. Reject anonymous, Basic and API-key credentials on
    the permissions endpoint without marking it public or authenticating twice.

- d80b159: Include Poppler and validate LibreOffice, fonts and two-page UTF-8 extraction before document preview execution. Add the isolated LibreOffice NsJail binding and retain dependency, conversion, extraction and timeout diagnostics. Publish a new Runtime Suite artifact and regenerate production digest bindings through the release workflow; existing production locks are not changed by this source fix.
- 0bcd7a7: Prevent independent background Assistant tasks from inheriting the caller's workspace storage lock leases during execution creation and subscription. Preserve authorization and invocation context, idempotent dispatch, and stale-owner fencing so tasks can read and save results after the caller releases its lock.
- c59009d: Add a built-in NsJail Compute Runtime Provider so open-source deployments can run Python and JavaScript Workspace Script Actions without a Pro Runtime Provider. The Runner includes the pinned Compute rootfs and a separate authenticated, offline Jobs protocol with read-only inputs, bounded scratch storage, cgroup v2 resource limits, streamed host invocations and deterministic cleanup. Update both API and Runner together; Compute remains unavailable on older Runners or without cgroup v2 isolation.
- 06be3c0: Provide hardened open-source NsJail bindings for AnyDoc and OpenDataLoader document Jobs, with locked native/Java/OCR dependencies, isolated profile lifecycles and real image acceptance checks. Correct document Artifact catalog families and validate release metadata. Deploy the matching API and Runner together; existing Runners fail document readiness closed.
- 389933d: Require pipeline templates to declare their supported application and project types. Filter the configuration catalog and enforce the persisted project type when saving configurations and starting runs, so templates cannot execute in unrelated projects.

    Upgrade pipeline contributions together with the host and create compatible configurations for typed projects; legacy definitions without an explicit project type are not implicitly accepted. Preserve runtime scope in the remote-view preview host for realistic plugin verification.

    This release intentionally remains on the 3.x patch line. Before upgrading, add
    explicit `projectTypes` declarations to existing pipeline contributions and saved
    templates. Older templates are rejected; no compatibility fallback is provided.

- c59009d: Preserve known Sandbox Runtime dependency error codes across the Analytics boundary with safe, localized remediation and retry policy. Keep arbitrary plugin HTTP errors, messages and execution details redacted.

    Allow targeted Runtime family publication without npm publication or rebuilding already published families, and verify the full API manifest contract before image promotion.

    Report invalid Action script inputs separately from Runtime startup failures, with fixed guidance about the Workspace script entrypoint and standard-library contract. Runner output remains private.

- Updated dependencies [2e052d5]
- Updated dependencies [d80b159]
- Updated dependencies [b743428]
- Updated dependencies [389933d]
- Updated dependencies [32d695d]
- Updated dependencies [c59009d]
    - @xpert-ai/server-core@3.26.2
    - @xpert-ai/plugin-sdk@3.26.2
    - @xpert-ai/contracts@3.26.2
    - @xpert-ai/desktop-protocol@0.3.10
    - @xpert-ai/server-auth@3.26.2
    - @xpert-ai/server-common@3.26.2
    - @xpert-ai/server-config@3.26.2

## 3.26.1

### Patch Changes

- c553b26: Introduce one canonical Analytics source model and runtime for database connections, versioned Definitions and Artifacts. Add scoped configuration management and settings UI, and restrict DataSource Types to real database drivers. Remove versioned protocol adapters and migration inventory. Analytics plugins and saved documents must use the canonical source envelope; this release intentionally does not decode historical Bindings.

    Use the shared JSON Schema form and Zard controls for Analytics settings, including nested schema references, union choices and JSON values. Fix the settings navigation icon.

    Add scoped Agent definition authoring, provider inspection/preflight, and retry-safe immutable registration. Make Analytics settings a management-only surface.

    Resolve unnamed MCP servers consistently between automatic definition discovery and the MCP runtime, and reject ambiguous normalized server identities.

    Explain duplicate-grain validation failures to Agent tools without exposing upstream errors, enabling repair of search-result tables that contain multiple snippets per URL.

- 4d2e927: Correct invalid GraphRAG identity model responses once before failing the document job, preserving strict candidate validation and saved extraction reuse.
- 32bb151: Fix Linux template file initialization by reusing validated directory handles during create-only writes. Preserve existing files, directory containment, and rejection of untrusted symlinks.
- 2984151: Show the explicit Project tasks capability label in Studio middleware settings before falling back to linked view titles. Preserve runtime activation, navigation and access checks for task results and coding execution views.
- d55c27c: Use an empty configuration only when middleware options are omitted across tool preview, testing, execution and View runtime resolution, including previously published Assistant nodes. Preserve explicit invalid values for provider validation and keep runtime node context consistent without rewriting saved graphs.
- a6f9323: Allow signed-in Assistant sessions to start Project pipelines with live Project, Assistant and Connector permission checks, without development-only environment or Project allowlists. Preserve durable delegation requirements for resource credentials and log safe diagnostics when pipeline observation is deferred.

    Resolve saved pipeline subjects to their authorized business Workbench view through an optional subject adapter entry, so opening the business workspace stays inside Bosi and selects the associated review.

    Make pipeline cards and headers more compact, add persistent zoom and fit-to-view controls, and combine zoom with the status bar. Separate sequential steps and logical nodes into dependency-ordered columns with dedicated control headers and dividers, and place lane execution indicators at the bottom right.

- 2bdca1e: Align the active Project tasks tab underline with the navigation bar's bottom border by removing the tab list inset and making tab buttons fill its height.
- Updated dependencies [c553b26]
- Updated dependencies [80b5c53]
- Updated dependencies [d55c27c]
- Updated dependencies [a6f9323]
- Updated dependencies [37ae32f]
    - @xpert-ai/contracts@3.26.1
    - @xpert-ai/plugin-sdk@3.26.1
    - @xpert-ai/server-core@3.26.1
    - @xpert-ai/cli-model-profiles@0.2.1
    - @xpert-ai/desktop-protocol@0.3.9
    - @xpert-ai/server-auth@3.26.1
    - @xpert-ai/server-common@3.26.1
    - @xpert-ai/server-config@3.26.1

## 3.26.0

### Minor Changes

- 23b505e: Allow side chats to fork the latest sealed assistant reply while the source keeps running. Validate and copy pinned root, subgraph and ancestor checkpoints without pending work or live Goals. Reuse the created thread when a request is retried after the source advances.

    Expose the same behavior from Conversation Map and return a localized explanation when no sealed reply is available. Keep bodyless legacy copies idle-only and preserve historical input editing. Shared checkpoint references remain a separate, unimplemented architecture proposal.

### Patch Changes

- c9027ea: Prevent new-version Assistant publication from cascading a version-number update into its primary Agent and falsely reporting AgentOutdated when the Agent inherits its model. Preserve stale-Agent checks, transactional version backups and rollback, and cover these paths with PostgreSQL regression tests.
- 138821f: Allow Assistant templates to select an authorized language model without requiring a Primary configuration. Resolve existing bindings and eligible defaults from the governed model catalog, preserve model options, and revalidate access before installation.
- 629d5fa: Preserve the current organization when initializing MCP services and connections from tenant-installed plugins. Keep organization instance state and synchronization scoped to that organization.
- d3ad3a5: Refresh the Cloud assistant sidebar after successful template installation. Preserve installation history while reporting current target availability, disable opening deleted or inaccessible assistants in Cloud and Desktop, and clear stale opening errors when starting another installation. Keep interrupted-request recovery and idempotency intact.
- 54778dc: Extend the existing schema-sync deployment job with TypeORM SQL migrations. Ordinary tables still synchronize from entities; explicitly SQL-managed tables are excluded. Package module-local SQL and checks, preserve migration checksums, support verified baseline adoption, and serialize host/plugin DDL using a shared PostgreSQL lock.

    Disable API startup DDL in development as well as production. Share installed plugin mounts with Compose migration jobs and fail on incomplete plugin registration. Preserve legitimate undispatched ModelExecution calls during baseline adoption, with regression coverage for independently reconstructed legacy databases.

- Updated dependencies [f0590e2]
- Updated dependencies [23b505e]
- Updated dependencies [d3ad3a5]
- Updated dependencies [54778dc]
    - @xpert-ai/contracts@3.26.0
    - @xpert-ai/server-core@3.26.0
    - @xpert-ai/server-config@3.26.0
    - @xpert-ai/desktop-protocol@0.3.8
    - @xpert-ai/plugin-sdk@3.26.0
    - @xpert-ai/server-auth@3.26.0
    - @xpert-ai/server-common@3.26.0

## 3.25.0

### Minor Changes

- 3e0460d: Align the core platform packages on a shared release line. API, Cloud, Contracts, SDK and server foundations move together to the next minor version.

### Patch Changes

- babce0b: Return typed errors for disallowed or unavailable Assistant model selections. Preserve failed execution and thread error details while releasing the run claim after admission rejection.
- c2b52ba: Allow published Assistants to continue after ordinary plugin version or resource definition changes, with non-blocking update recommendations. Preserve exact installation snapshots, explicit template version requirements, scoped dependency availability and ownership, immutable artifact integrity, and actionable runtime errors.
- 4ff6010: Use the resolved model context window consistently for primary calls and context compression. Preserve explicit provider limits and remove model-name guesses that can incorrectly reject summary input for custom endpoints.
- 0f55121: Preserve explicitly declared streaming tool calls when converting legacy custom model settings. Share the conversion between model catalogs and execution admission, keep saved model configuration features authoritative, and require a separate explicit declaration for multi-tool-call support.
- 854a4c0: Expose optional business-task concurrency policy on Project type declarations and
  their catalog. Entity-backed applications enforce it in business dispatch and
  claim services; generic Agent execution and model configuration are unchanged.
- 1b5096f: Validate provider credentials before saving by reusing model discovery when supported, or by testing a user-selected model or endpoint. Expose an optional SDK validation policy and typed preview API, show discovered models and actionable authentication errors, and repeat validation on save without persisting the test target.
- 2aada62: Include runtime entities in standalone schema synchronization so externally managed fresh databases contain Sandbox jobs and managed services, invocation and delivery records, and the other entities already registered by runtime feature modules.
- Updated dependencies [3e0460d]
- Updated dependencies [babce0b]
- Updated dependencies [c2b52ba]
- Updated dependencies [ba77738]
- Updated dependencies [4ff6010]
- Updated dependencies [0f55121]
- Updated dependencies [8a0c256]
- Updated dependencies [27fab44]
- Updated dependencies [854a4c0]
- Updated dependencies [1b5096f]
- Updated dependencies [1cd5a33]
    - @xpert-ai/server-auth@3.25.0
    - @xpert-ai/server-common@3.25.0
    - @xpert-ai/server-config@3.25.0
    - @xpert-ai/contracts@3.25.0
    - @xpert-ai/plugin-sdk@3.25.0
    - @xpert-ai/server-core@3.25.0
    - @xpert-ai/desktop-protocol@0.3.7

## 3.14.1

### Patch Changes

- Updated dependencies [2e7af88]
    - @xpert-ai/plugin-sdk@3.24.0
    - @xpert-ai/server-core@3.10.9

## 3.14.0

### Minor Changes

- c4f9bb3: Add organization member sharing and scoped user-group authorization for Assistants. Separate resource sharing from organization group management, enforce active organization membership and runtime-only grants, and keep access changes consistent across published versions.

    Use the existing Zard UI theme for the sharing page and hide group authorization when the account cannot view organization user groups.

### Patch Changes

- 2e488be: Manage data retention exclusively from the default tenant and apply its cleanup switches and retention periods to all tenants. Ignore other tenants' previous retention overrides, preserve conversation references and pending settlements, and retain model usage facts when removing expired call records. Only default-tenant SuperAdmins can change these global policies; missing or disabled default policies do not trigger cleanup.

    Keep retention parameters out of the generic tenant settings editor and only display saved changes after the request succeeds. Failed saves preserve the original value and editable draft and show an error.

- Updated dependencies [c4f9bb3]
- Updated dependencies [2e488be]
    - @xpert-ai/contracts@3.23.0
    - @xpert-ai/server-core@3.10.8
    - @xpert-ai/desktop-protocol@0.3.6
    - @xpert-ai/plugin-sdk@3.23.1

## 3.13.0

### Minor Changes

- ddeb74f: Add presentation-only skill command and subcommand metadata to portable Agent Plugins. Resolve shortcuts from pinned selections, re-authorize explicit skill activation, and preserve literal subcommand arguments in task messages and history.

### Patch Changes

- 5afe7d1: Add the optional package-level Agent Plugin role: capability, assistant, or subagent. Hide only assistant-role packages from ChatKit discovery while keeping all valid templates in the Assistant marketplace.

    Support selection-purpose catalog reads so existing conversations retain resource metadata and pinned references. Role changes do not revoke execution access or alter template dependencies. Deploy this API before the matching ChatKit update and import role-bearing packages only after upgrading the parser.

- 94dd967: Add background Agent plugin updates from a selected Git branch and a preview for cleaning unused old versions. Preserve existing Assistant and conversation references, configured versions, and disabled state. Reimports verify and repair missing or damaged files without changing package or binding identities. Retired files use a durable cleanup queue so failures can be retried safely.

    Existing SQL-managed databases must apply the included Agent plugin maintenance migration before deployment; existing bindings remain protected by default.

    Reuse locked database connections for template reference reservations and background maintenance work so concurrent requests cannot starve their lock holders of a connection.

- 8ecf7b0: Expose non-assistant-role package templates as conversation sub-agent capabilities. Preserve package selection and existing skills/MCP tools while adding one lazy delegation tool per template.

    Execute authorized template snapshots through the native Agent invocation runtime without installing or publishing Assistants. Pin dependency/model configuration, isolate task state, files and onboarding, and preserve checkpoint approvals, cancellation and execution ownership. Assistant-only packages and the template marketplace retain their existing behavior.

    Revalidate published Assistant access or Project membership and Assistant binding before invocation, replay and task initialization. Reject revoked access and changed package snapshots before resolving dependencies or writing task files.

    Deploy with the matching SDK and ChatKit template-component changes. Runtime dependencies and shared connections must already be configured; delegation does not install dependencies or schedule template routines.

- 616bab6: Allow automatic context compression during long tasks at complete tool cycle boundaries. Preserve the current user request, recent and in-flight tool calls, and matching tool results so compressed histories remain valid. Keep manual compression at whole-turn boundaries.
- 94dd967: Run one-click official Agent plugin imports as background jobs so large catalogs no longer keep a single HTTP request open. Persist progress per tenant and organization, show incremental results, and resume the same Git snapshot after page reloads or API restarts without repeating completed imports. Duplicate requests reuse the running job, and partial package failures remain visible.
- 1a60257: Include published Agents from organization-shared workspaces in group invitation candidates while preserving tenant, organization, group-owner, and authoring permission boundaries. Show only the latest Agent versions and exclude active group members, including other versions of an Agent already in the group, before pagination.

    Apply stable database pagination and let Desktop load all candidate pages. The API keeps its array response and accepts optional limit and offset parameters; the ChatKit load-more interface requires the matching SDK and ChatKit releases.

- 616bab6: Resolve published Assistant environments through runtime authorization so users allowed to run an Assistant can use its configured environment without authoring workspace access. Draft execution retains authoring access checks.
- 616bab6: Add the SandboxWorkspaceMount contract and optional workspaceMounts provider creation option for mounts resolved after application authorization. Include conversation scope in application-side Sandbox acquisition and cache identity without forwarding business authorization context to providers.
- ddeb74f: Bind an enabled template sub-agent's unspecified Sandbox provider to the parent Assistant's configured provider before dependency validation and execution snapshotting. Preserve explicit template providers and reject unavailable providers before creating task state.
- Updated dependencies [5afe7d1]
- Updated dependencies [94dd967]
- Updated dependencies [8ecf7b0]
- Updated dependencies [94dd967]
- Updated dependencies [616bab6]
- Updated dependencies [4bf9514]
- Updated dependencies [616bab6]
- Updated dependencies [ddeb74f]
    - @xpert-ai/contracts@3.22.0
    - @xpert-ai/server-core@3.10.7
    - @xpert-ai/plugin-sdk@3.23.0
    - @xpert-ai/desktop-protocol@0.3.5

## 3.12.4

### Patch Changes

- 4e29238: Resolve Agent Plugin connector definitions from persisted tenant and organization configuration so catalogs, OAuth callbacks and runtime calls work across API replicas and restarts. Preserve historical connector identities and authentication methods when a native provider replaces generic MCP OAuth.

    Allow supported connectors to select or create a system integration in the connection dialog, remember its ID for reconnects, and resolve application credentials using the connection's persisted scope. Generate integration names automatically and deduplicate retries. GitHub requires the companion GitHub Connector plugin update to expose this flow and replace dynamic client registration.

- ab15014: Fix Conversation Map validation errors when newly created conversations do not yet have a title, with a consistent fallback for missing or blank titles.

    In tree mode, combine uninterrupted message paths into summary nodes and split them at actual message forks. Show only the latest human question and a short AI reply, and open the actual conversation history for message details and individual message actions. Read lightweight ancestry metadata and batch only the message bodies needed for summaries instead of loading complete histories for every branch. Preserve relation graph, list, and search behavior.

- 3b7f2cd: Extend the existing api_key table and authentication flow with USER-bound personal keys in account settings, with one-time secret display, hashed storage, expiration and revocation. Use the same endpoints and authentication flow as existing API keys, restoring the personal key's human owner and current permissions. Preserve ordinary login-only management endpoints and the existing resource-key and ChatKit session flows; no personal-key-specific route opt-in is required.

    Instances that tested the separate-table draft can preserve those credentials with the one-time `packages/server/src/api-key/personal-api-key/migrate-personal-api-keys.sql` script after schema synchronization.

- Updated dependencies [4e29238]
- Updated dependencies [3b7f2cd]
- Updated dependencies [2f25689]
    - @xpert-ai/plugin-sdk@3.22.2
    - @xpert-ai/server-core@3.10.6
    - @xpert-ai/contracts@3.21.3
    - @xpert-ai/desktop-protocol@0.3.4

## 3.12.3

### Patch Changes

- 558b1cd: Add provider model discovery and incremental imports for LLM, embedding, and rerank models. Preserve edited configuration across synchronization, expose model sources and editable limits, and apply the synchronized catalog to model selection and execution access.
- f60db7b: Remove the legacy Project migration service and its automatic startup backfill. API startup no longer scans existing Projects, rewrites legacy membership or task state, indexes old assets, or disables enabled automations. Keep normal Project creation, content initialization and plan provisioning in their existing business services.

    Deprecate `project.members` in favor of `memberships` and the Project membership API. Legacy membership data is not migrated or used as an authorization fallback.

- Updated dependencies [f60db7b]
- Updated dependencies [558b1cd]
    - @xpert-ai/server-core@3.10.5
    - @xpert-ai/contracts@3.21.2
    - @xpert-ai/plugin-sdk@3.22.1
    - @xpert-ai/desktop-protocol@0.3.3

## 3.12.2

### Patch Changes

- e42fc94: Make tenant and organization Agent Plugin installations directly available in the ChatKit Plugins menu. Remove workspace publishing and addition from Cloud and Desktop, prepare selected runtime resources on demand, and retain existing conversation versions, expert mappings and Connector configuration.

    Tenant packages inherit into organizations without sharing Connector credentials. Existing databases created with the original Agent Plugin SQL schema should apply `20261012-agent-plugin-installation-scope.sql` to allow tenant-scoped records.

- 795f24a: Unify managed Assistant application state under WorkspaceFilesRuntimeCapability.appData(). Resolve namespaces from loaded plugin metadata; revalidate the current actor and published Assistant on every operation. Shared workspaces remain supported unless the application requires user isolation. Reuse atomic Volume writes and shared-filesystem locks, and protect .apps from generic Files, downloads, parser inputs and sandbox file uploads. Preserve Studio draft access through explicit authoring authority.

    NsJail Runner protocol 3 masks .apps with an empty read-only mount and blocks file RPC access. Upgrade the Runner before the API; older Runners fail closed. Local Shell is trusted development execution and does not provide OS isolation. No old application data is migrated.

    Pin application handles to their original workspace, and reject private file projections after a switch to shared storage. Renew lock leases only after successful filesystem heartbeats, verify lock ownership before mutations, and preserve replacement owners on release. Reject root aliases into managed data and protect managed descendants during recursive deletion.

- 7de8eae: Update ChatKit packages to 0.14.2 to preserve pending project confirmation when restoring conversations, and synchronize the API, Web and Desktop deployment lockfiles.
- f304e7b: Expose the current user's ClawXpert initialization status and recover missing or inaccessible bindings through the existing membership bootstrap queue. Recheck active organization membership before delayed jobs run, retain initialization failures for retry, and keep default workspace skill setup independent of ClawXpert creation failures.

    Add an explicit Primary LLM verification endpoint with bounded output and a 20-second deadline, and include the configured model when reading an available Copilot.

- d9db433: Reuse the desktop model cascader across application, template and assistant settings with custom field labels. Preserve authorized provider logos from Xpert, connection, capability and context metadata for model search and comparison without exposing credentials or changing installation selections.

    Keep the portaled model list scrollable inside desktop dialogs while preserving focus and background scroll locking.

- 672810f: Preserve authorized MCP App results after interactive sessions expire and allow explicit recovery without rerunning the original tool. Recheck current message, Assistant and connector access, prevent stale replicas from replacing renewed sessions, and remove saved history with its owning conversation or messages.

    Expose a server-only View middleware runtime capability so plugins can reuse authorized Assistant configuration and connector bindings without inventing an Agent execution. Redact session credentials from HTTP request URLs and query logs.

    When TypeORM schema synchronization is disabled, apply `packages/server-ai/src/mcp-app-runtime/migrations/20261012-mcp-app-history.sql` before deploying the history and recovery endpoints.

- 94ca78f: Enable MCP Apps in all environments without a separate opt-in setting. Remove the global feature gate from App registration, restoration and resource/RPC access so production assistants can present configuration forms by default.
- 23c94f4: Preserve pending project creation across history restoration and recover affected conversations during authorized App confirmation. Keep existing project bindings and personal conversations immutable.
- f816d25: Update the ChatKit packages consumed by Xpert to 0.14.1 and synchronize the API, Web and Desktop deployment lockfiles.
- Updated dependencies [e42fc94]
- Updated dependencies [795f24a]
- Updated dependencies [7de8eae]
- Updated dependencies [f304e7b]
- Updated dependencies [d9db433]
- Updated dependencies [a2e5e2c]
- Updated dependencies [672810f]
- Updated dependencies [97b58fc]
- Updated dependencies [f816d25]
    - @xpert-ai/contracts@3.21.1
    - @xpert-ai/plugin-sdk@3.22.0
    - @xpert-ai/server-core@3.10.4
    - @xpert-ai/desktop-protocol@0.3.2

## 3.12.1

### Patch Changes

- 1435b5b: Expose HTTP API request counts and response-duration histograms by full registered route template, method, status, response type, and completion outcome. Track case-insensitive API paths and parameterized or aliased router mounts without retaining resolved request identifiers. Keep SSE and aborted responses separate, exclude scrapes and health checks, and provide a 500ms bucket for slow API request monitoring.
- 9178ba1: Fix group Composer resource browsing, selection validation, and connector authorization for conversation-scoped ChatKit sessions. Recheck the live group membership and selected published Assistant before invoking resource services as the authenticated human, preserve Project and resource access checks, and restore the original request context after each operation.
- ae1fb5f: Add scoped knowledgebase discovery, readiness and action-permission APIs with authorization-aware cursor pagination. Preserve the legacy list behavior with deprecation guidance, and fail indexing when supplied generated-image semantics are invalid instead of indexing placeholder content.

    Clarify runtime and provisioning API responsibilities, and organize the SDK guides into English documentation with updated navigation, branding, package assets and cross-references.

- Updated dependencies [75f1cd3]
- Updated dependencies [ae1fb5f]
    - @xpert-ai/desktop-protocol@0.3.1
    - @xpert-ai/plugin-sdk@3.21.1
    - @xpert-ai/server-core@3.10.3

## 3.12.0

### Minor Changes

- 4fff330: Upgrade the shared ChatKit packages to 0.13.0 across Cloud, Desktop and server-side chat contracts, keeping workspace and deployment dependency locks aligned.

    Support shared group conversations with human and digital expert participants through the existing ChatKit chat, composer, header and workbench. Include participant-aware messages, member management and links to digital expert execution conversations, along with the new-tab workbench fallback and model names in context usage information.

### Patch Changes

- eecb9fa: Configure required builtin toolsets when enabling marketplace applications. Discover and deduplicate template dependencies across Assistant suites, select authorized source configurations, and provision independently managed copies before installing Assistants. Preserve toolset IDs during repair, roll back newly created copies on failure, and include them in installation health checks.

    Prepare a scoped configuration Workspace before opening toolset authorization. Persist new toolset bindings directly in that Workspace, support resuming or explicitly discarding unactivated configuration, and retain saved authorization after activation failures. Reject invalid Workspace identifiers before database access.

- 6fd5b42: Authorize Assistant runtime files through the exact published Assistant's access policy, independently of authoring workspace membership. Users granted access through a user group can read, upload, modify and delete shared Assistant files; user-scoped files remain isolated to the authenticated user. Revalidate access across runtime file entry points while preserving Studio authoring checks and Project access rules.

    Move conversation runtime file operations under `/ai/conversations/:id/workspace/*` to avoid colliding with the parsed attachment listing at `/ai/conversations/:id/files`. Preserve legacy single-file routes and deploy alongside the matching `@xpert-ai/xpert-sdk` Workbench route update. Document the two workspace concepts and verify collaborative access with local accounts.

- 0ee0b6c: Let conversation admission claim background Assistant runs instead of pre-marking conversations busy. Finalize reserved executions when startup is rejected and normalize nullable task errors to the optional receipt contract.
- 28ad9f5: Allow authenticated ChatKit hosts to read granted previews and downloads without browser cookies. Revalidate file-session ownership, Assistant binding, current resource access and file identity; preserve scoped grants, expiry, revocation, HEAD and byte-range responses.
- 7b1c018: Fix PostgreSQL UUID/text parameter comparison in personal workspace lookup, which caused Bosi onboarding to return HTTP 500 before loading capabilities and services. Preserve scoped workspace reuse and cover first-time creation and retries with PostgreSQL regression tests.
- f76a9c9: Let organization administrators import the official Agent plugins from one Git snapshot with a single button. Reuse existing package versions, isolate package failures, and display import results without granting workspace access. Expose the shared import command for system setup.
- c9f9379: Group Knowledge capabilities under `rag/capability` and expose resumable upload sessions through `Documents.uploads`. Support idempotent document imports without automatic processing, plus filename and folder-path search with MIME type filters so unprocessed images remain discoverable.

    Allow organizations to read public tenant libraries while requiring super administrators to explicitly select tenant scope before managing them. Keep document processing behind write-access checks without switching the caller's request scope. Release the SDK and host implementation together for the new upload API.

- eecb9fa: Support explicit coordinator and nested role dependencies in application Assistant suites. Validate delegation graphs, publish dependencies before callers, and include nested links in installation health checks. Repair entry-only installations in place, restore published drafts when needed, and retain scoped partial resources and all existing knowledgebase IDs for idempotent retries.
- 2e4de0a: Refresh the packaged coding execution, knowledge workbench, project tasks, scheduler detail, and conversation map assets so the shipped remote components match their current source implementations.
- 462f53d: Clean up audio files staged by the speech-to-text buffer API after transcription succeeds or fails, while leaving caller-owned uploads untouched. Log cleanup failures without discarding a transcript or masking the original transcription error.
- 82b8db4: Preserve the ENOENT error code when scoped workspace file operations encounter missing files or an uninitialized root. Document the in-process runtime file contract so plugins can distinguish missing files from other failures without interpreting localized messages. Keep path boundaries and HTTP error responses unchanged.
- Updated dependencies [eecb9fa]
- Updated dependencies [17e0342]
- Updated dependencies [f76a9c9]
- Updated dependencies [c9f9379]
- Updated dependencies [eecb9fa]
- Updated dependencies [c5e19d5]
- Updated dependencies [4b7a346]
- Updated dependencies [4fff330]
- Updated dependencies [82b8db4]
    - @xpert-ai/contracts@3.21.0
    - @xpert-ai/desktop-protocol@0.3.0
    - @xpert-ai/plugin-sdk@3.21.0
    - @xpert-ai/server-core@3.10.2

## 3.11.0

### Minor Changes

- a01cd48: Add the realtime voice model capability, model protocol adapter contract, and Bosi voice sessions. Assistant creation and settings can select an independently authorized realtime model and voice. The host relays bounded PCM audio over an authenticated, single-use-ticket WebSocket and dispatches durable Assistant tasks independently of call lifetime. Create the voice tables and timing columns through the platform's existing TypeORM entity synchronization (the schema-sync job in externally managed deployments), and configure allowed renderer origins before enabling calls. No separate realtime voice SQL migration is required.

    Introduce host-owned message envelopes with explicit source, target, correlation, and presentation for voice and future Assistant/Agent messages. Persist them in a dedicated typed `ChatMessage.messageEnvelope` JSONB column. Retain runtime execution, retry and branch history while applying consistent public-history filtering and protecting provenance from client edits. Apply the message-envelope migration before deployment.

- fd67ba0: Commit Runtime result references and outbox intents atomically, deliver them through Handoff with durable inbox acknowledgements, and arbitrate bounded waits against stable follow-up executions. Enforce thread writer admission, approval/user-stop barriers, current authorization, and recovery without replaying ambiguous CLI or model runs.

    Recover pending Project dispatch intents and observe running invocations independently of their parent. Project only the current unchanged attempt into in-progress, review or blocked; keep final business acceptance separate. Add owner-scoped delivery inspection and explicit redrive endpoints, and preserve review in simple-project task editing.

    Apply `20261006-runtime-reliable-replies.sql` after `20261006-project-task-runtime.sql` before deploying. These changes have local unit and isolated PostgreSQL coverage; live Computer/CLI acceptance remains a separate step.

- 00b626e: Separate Project Task creation from execution and add authorized Runtime discovery, explicit idempotent task dispatch, specification snapshots and task details. Persist attempts and pinned dispatch intents before launching through the existing Invocation runtime; serialize Project execution admission and preserve native handoff behavior.

    Support the built-in Project general agent as an explicit caller/reply identity. Computer invocations from this caller require a binding with an explicit `modelSource` referring to an accessible Assistant in the Project workspace; that Assistant supplies model policy, not caller identity or task ownership.

    Apply `20261006-project-task-runtime.sql` before deploying the host. This stage supports durable dispatch identity and explicit retry/inspection, but does not enable autonomous recovery scanning, reliable result messages, automatic continuation or acceptance workflows.

    Replace the legacy ProjectToolset and its creation command with the built-in `project-tasks` Middleware Plugin. Project general agents load it from the registry; Assistants can configure it through ordinary Plugin nodes and tool preferences. Preserve the six tool names while validating host-owned project/caller scope, localizing tool display metadata, and retaining Invocation status ownership.

- 3142346: Support explicit file/archive delivery in project task delegation, pin selections in durable dispatch intents and reject changed selections on replay. Share the delivery schema through contracts while preserving SDK exports. Reject wildcard paths before delegation and retain evidence-only review confinement.
- 98a7367: Add the versioned thread activity snapshot contract. Persist background Runtime
  continuation streams and expose authorized conversation discovery. Emit task and
  delegation resource cards into their owning messages and project current states
  without querying the Coding CLI from each viewer.
- 2858f0a: Add provider-scoped extensions for runtime work-area resolution. Host modules can
  map authorized project paths into an existing runtime without coupling shared
  Agent and conversation code to a specific runtime implementation. Keep default
  path mappings when no extension applies, propagate authorization errors and preserve
  passive lookups without filesystem creation.

    Centralize sandbox target selection for Agent invocation and conversation access:
    an explicitly selected environment takes precedence over project and user bindings.
    Keep this policy in the Sandbox layer, independent of the work area's storage and
    path mappings. Project files remain in their project volume when execution uses a
    separate environment, and active acquisition and passive lookup use the same target.

### Patch Changes

- d18aa7f: Allow up to 128 exact relative file paths in explicit Agent output deliveries, for
  both individual files and archives. Keep relative-path validation and wildcard
  rejection unchanged.

    Extract the existing 10 MiB Assistant workspace upload limit into a shared server
    constant so runtime adapters can reuse it without depending on the HTTP controller.
    This does not change upload size or workspace access checks.

- b86bba1: Add resumable personal Bosi onboarding with tenant, organization and user isolation, private workspace preparation, workspace service connections, capability-aware model selection and recoverable template installation. Reuse existing Assistant bindings and persist initialization and welcome progress.

    Add authorized public Assistant name and avatar updates, a Desktop appearance studio with configurable characters, uploaded images and pets, and ChatKit appearance and computer controls. Preserve published configuration when saving profile fields and keep Assistant capability changes behind explicit settings saves.

- bf33018: Make managed background Coding CLI permissions configurable through the existing
  tenant model execution policy, defaulting to allow with per-tool restricted
  overrides. Pin the selected mode in runner receipts and keep evidence-only review
  restrictions. Advertise supported modes in CLI profiles; leave interactive and
  managed shell sessions unchanged.
- b66bdcc: Render Coding Execution View as a compact WebTUI-style transcript with host, paper, charcoal and midnight themes. Preserve Activity nodes, text selection, focus, disclosures and paused scrolling across incremental updates. Add loaded-output search and keyboard navigation, deduplicate SDK result summaries, and retain existing scoped downloads and execution mechanisms.

    Use shared shadcn Button, Badge and Select components for the host-themed header, and scale transcript typography with the relative text-sm size.

- aa33949: Show bundled Coding CLI brand logos in execution headers, project task/attempt views and resource cards. Prefer published color variants, retaining monochrome when unavailable. Project graphs expose authorized executor identity, keeping the latest implementation separate from review attempts and preserving registered business icons. Unknown tools retain generic icons; status, execution and collection mechanisms remain unchanged.

    Keep brand assets, licenses and the React component together in shadcn-ui/brand-icons. Provide a React-free data entry for server resource cards; Coding runtime identity mapping stays in its domain adapter.

- d4dba33: Add the Conversation Map data and action services with authorized Assistant-family pagination, visible message search, branch-aware summaries, and typed branch titles. Reuse existing conversation creation, rename, branch, and navigation services, and return the existing side chat on request retries even after its source starts another run.
- 01fd502: Add the on-demand Conversation Map Workbench View with shared shadcn controls, React Flow layouts, searchable conversation and branch navigation, and host-backed display preferences. Include compact directory rows, content-sized cards, accessible action tooltips, and reproducible source builds.

    Use `agent.workbench` as the canonical Assistant Workbench slot. Normalize legacy `agent.workbench.fixed` and `agent.workbench.main` requests and plugin declarations at the host boundary, preserving authorization and opening preferences without duplicate views.

- deff039: Add persisted conversation Resource Cards, the public emitResourceCard helper and optional transactional Project creation receipts. Cards use typed Workbench navigation without changing file Artifacts. Scheduler creation now emits a receipt and offers an on-demand, authorized detail/edit/history View. ChatKit and Xpert SDK companion releases are required for the UI; publish public contracts/SDK before consuming plugins.

    Opening an Assistant Project target with a View now opens a separately scoped host tab, retaining the current conversation, composer and ChatKit mount. The target Project is authorized independently, and its View scope survives refresh and browser history. Explicit Project selection without a View retains its existing workspace-switch behavior.

- 1748ad6: Download authorized execution files in Desktop through the signed-in host session. Preserve grant ownership, organization and resource checks, reject redirects and keep existing files intact on cancelled or interrupted downloads. Web cookie-based downloads remain supported.
- ada086b: Declare jsdom as a direct Desktop development dependency so isolated installer builds can run the renderer tests without relying on transitive server dependencies. Regenerate the Desktop dependency lock for reproducible CI installs.

    Use ES2020-compatible quote escaping for execution usage CSV exports so the Web production build succeeds without raising its browser library target.

    Exclude test-support directories from the server-ai production compilation so Jest mocks remain available to tests without entering API build output.

- b66bdcc: Add optional invocation activity capture and an independent Coding Execution View. Persist scoped, resumable public CLI activity and private bounded output archives; unify direct runtime cards and project execution navigation without coupling collection to task acceptance.
- b86bba1: Add execution-scoped model grants, protocol bridges, CLI launchers, budget enforcement, attributed usage settlement and audited reconciliation. Expose the native model SDK and scoped host runner capability, and accept CLI prompt-cache hints without forwarding provider credentials to execution environments.

    Add typed Agent execution results, authorized file delivery and bounded task observation. Preserve background execution during logout, centralize conversation file access, retain explicit Assistant middleware configuration, and allow validated text-only receipts from image-capable tools. Include the API and Web releases required by these shared contracts and runtime changes.

- f5add6a: Remove the ModelExecution per-request input cap and the byte/token comparison from
  Chat, native and bridged CLI requests. Read and discard legacy maxInputTokens in
  persisted policies and grants. Reserve estimated request tokens plus output against
  cumulative budgets; settle using provider usage facts as before.

    Expose the selected model's catalog context window to CLI profiles instead of deriving
    it from tenant input limits. Custom CLI profiles must migrate from limits.maxInputTokens
    to optional model.contextWindow. Upgrade the host and profiles together and start a new
    execution to regenerate CLI configuration.

    Remove the extra output cap and fixed Qwen/CodeBuddy turn caps. Use optional catalog
    output metadata for CLI configuration, make execution token budgets explicit opt-ins,
    and distinguish rate/concurrency errors from budget exhaustion. Honor active response
    streams using an inactivity timer, and do not recover live grants as lost workers solely
    because their calls are old. Republished Assistant versions no longer invalidate an
    otherwise authorized execution.

- c941907: Define versioned Project Task execution specifications, implementation/review purposes, evidence references and distinct invocation receipts. Add host-validated Runtime message provenance, reply metadata, progress observations and shared event/consumption identities.

    This is the contract stage only. Durable Project Task dispatch, outbox/inbox consumers and automatic result delivery are not enabled by these declarations. Deploy compatible contracts, SDK and host before producing the new Runtime envelopes.

    Use the published `@xpert-ai/chatkit-types` 0.11.1 package and declare the contracts package's Zod peer dependency. Host UI package upgrades follow with the live conversation integration.

- 5878449: Use the project root as the default business working directory across Assistants while preserving separate assistant memory and conversation namespaces.
- c0dd14c: Add provider-registered business task types with localized labels and controlled Lucide icon tokens. Persist taskType in the existing type column, preserve legacy values, and resolve presentation independently of hierarchy, status and assignee. Project Tasks list, tree, Gantt, board and detail views share one icon renderer. No database migration is required.
- 6f8dc10: Show task details in a centered, responsive Dialog while preserving unsaved plan confirmation and focus restoration. Use the host's densityRootFontSize theme token for the task view's HTML root, with a 14px fallback.
- 3142346: Generate Project Task dispatch and decision idempotency keys in the host tool layer from scoped tool-call identity instead of requiring model-generated UUIDs. Preserve keys across replay and Agent run reconstruction, reject missing identity and model overrides, and retain existing service conflict checks and durable recovery records.
- 00db21e: Use normal tool steps for project task creation and updates, reserving conversation resource cards for actual execution attempts. Display validated independent review verdicts and readable executor names, and guide Agents to keep technical identifiers out of ordinary replies.
- 3185f56: Add explicit, revision-bound Project Task acceptance and rework decisions. Bind decisions to the current implementation, specification, and result or Artifact versions; keep retries idempotent and reject completion through generic task updates. Once independent review is requested, acceptance requires the latest valid passing review for that implementation.

    Expose runtime progress, delivery and consumption, review reports, decision history, and authorized human controls in Tasks & Timeline. OS provides the shared review protocol and validation; the current review dispatch gate requires the Computer OpenCode executor supplied by Pro. This batch does not include Computer execution, live conversation streams, or message cards.

    Apply `20261006-project-task-decisions.sql` after the task association and reliable reply migrations. Validation covers local tests and isolated PostgreSQL; it does not represent live model or CLI acceptance.

- 91953ce: Rename the task Workbench entry to Project tasks. Keep view tabs and responsive actions within the panel, add drag-to-pan scrolling for task tables and Gantt, and support time-axis zoom independently of hour/day/week granularity.

    Keep the pinned Gantt column header opaque so timeline labels do not show through it during horizontal scrolling.

- 55ec356: Add typed ModelRequest.requirements and mergeModelRequirements for per-call capability requirements, initially supporting ModelFeature.VISION. The host validates and snapshots middleware contributions, unions requirements across the call chain, and checks each invoked model including fallbacks. Required capabilities cannot silently degrade or substitute a static response. Calls without requirements retain existing behavior. Generic multimodal ToolNode support remains deferred.
- 00db21e: Add optional ResourceCardProvider registration and batched, read-only card resolution to the plugin SDK. Dispatch live conversation card updates through a single host handler with scoped provider lookup, resource identity validation and isolated deadlines. Migrate project task cards to this provider path while keeping unregistered types as saved snapshots. Keep initial project card construction and refreshed presentation together in ProjectTaskCardProvider.
- fffb0f4: Add the scoped `ToolImagesRuntimeCapability` for immutable tool image references and temporary verified model input. Bind storage and Artifact access to the current host conversation, enforce complete tool rounds and checksum validation, and keep image bytes out of tool messages and checkpoints. Legacy image-tool history is sanitized only in outbound request copies.
- 6f8dc10: Open task execution views within the current Agent Workbench without switching project/chat sessions. Preserve project-page navigation and the separate owner-conversation action.
- 6f8dc10: Separate task delivered files from execution history and acceptance controls. Read committed artifacts and export errors from the existing authorized task detail response instead of the legacy output summary.

    Render JSON replies and historical results as per-node expandable object/array trees in the Coding Execution View, retaining original-text copy, deep search, keyboard navigation and stable expansion/focus/selection across updates without relaxing result validation or changing execution behavior.

- 00db21e: Separate generic thread activity discovery from project task card projection through a typed CQRS command. Keep task permissions, invocation ownership checks and review verdict interpretation in the project module without changing the activity stream or card protocol.
- a131790: Add optional message anchors and originating-view preservation to Workbench conversation navigation contracts. The navigation resolver accepts an exact thread and message, validates thread ownership and visible user/assistant message membership, and retains the default thread behavior for older requests. Validate optional anchors at the HTTP boundary before resolving access.
- Updated dependencies [d18aa7f]
- Updated dependencies [b86bba1]
- Updated dependencies [a01cd48]
- Updated dependencies [1df94f0]
- Updated dependencies [bf33018]
- Updated dependencies [bf33018]
- Updated dependencies [b86bba1]
- Updated dependencies [aa33949]
- Updated dependencies [d4dba33]
- Updated dependencies [01fd502]
- Updated dependencies [deff039]
- Updated dependencies [b66bdcc]
- Updated dependencies [b86bba1]
- Updated dependencies [f5add6a]
- Updated dependencies [c941907]
- Updated dependencies [c0dd14c]
- Updated dependencies [00b626e]
- Updated dependencies [3142346]
- Updated dependencies [3185f56]
- Updated dependencies [98a7367]
- Updated dependencies [b86bba1]
- Updated dependencies [55ec356]
- Updated dependencies [00db21e]
- Updated dependencies [fffb0f4]
- Updated dependencies [b86bba1]
- Updated dependencies [49b60d4]
- Updated dependencies [d81dbe2]
- Updated dependencies [a131790]
    - @xpert-ai/contracts@3.20.0
    - @xpert-ai/plugin-sdk@3.20.0
    - @xpert-ai/cli-model-profiles@0.2.0
    - @xpert-ai/shadcn-ui@0.2.1
    - @xpert-ai/server-core@3.10.1
    - @xpert-ai/desktop-protocol@0.2.1

## 3.10.0

### Minor Changes

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

### Patch Changes

- 1e44173: Upgrade ChatKit UI to 0.5.13 and align ChatKit types on 0.5.9 across the host packages. Include the released history loading, reasoning, composer file selector, and plugin-provided approval presentation improvements.
- b62543f: Add editable prompt workflow scenarios, organization tags, expert associations, and expert-scoped capability selections. Refresh prompt management and command availability, preserve explicit field clearing, and send expanded editable prompts without expanding them again on the server.

    Requires the ChatKit types and UI release that introduces prompt scenarios and editable prompt drafts; update the host's ChatKit dependencies to that published release before shipping.

- bb24b02: Associate newly initialized template prompt workflows with the expert created from that template in both import and plugin installation flows. Preserve existing same-name workflows and their user-defined associations.

    Track template provenance to associate repeated installations with each created expert without changing user-owned, archived or global prompts. Initialize template prompts after publishing succeeds so failed installations leave no stale associations.

- Updated dependencies [8a78318]
- Updated dependencies [1e44173]
- Updated dependencies [c953822]
- Updated dependencies [b7983c8]
- Updated dependencies [08f66e7]
- Updated dependencies [b62543f]
- Updated dependencies [5f26e05]
- Updated dependencies [99d09ec]
    - @xpert-ai/contracts@3.19.0
    - @xpert-ai/plugin-sdk@3.19.0
    - @xpert-ai/server-core@3.10.0
    - @xpert-ai/server-auth@3.10.0
    - @xpert-ai/server-common@3.10.0
    - @xpert-ai/server-config@3.10.0
    - @xpert-ai/desktop-protocol@0.2.0
    - @xpert-ai/shadcn-ui@0.2.0

## 3.9.38

### Patch Changes

- Updated dependencies [5213185]
    - @xpert-ai/plugin-sdk@3.18.7
    - @xpert-ai/server-core@3.9.53

## 3.9.37

### Patch Changes

- 9a2a2a0: Transcribe scanned pages through the existing image-understanding model, retain page order, skip embedded placeholder pixels, invalidate older image results, and display localized image-recognition notices.
- 089e3ff: Accept upload formats advertised by registered parsers, process plugin-converted spreadsheets as document text, preserve shared processing settings, and translate bounded parser errors including unsupported CSV encoding.
- 4bc3aa0: Add managed offline Node and Java document Runtime profiles, pinned conversion and OCR dependencies, PDF page rendering, and serialized health probes with bounded failure caching.
- Updated dependencies [9a2a2a0]
- Updated dependencies [a8a251d]
- Updated dependencies [089e3ff]
- Updated dependencies [983b730]
    - @xpert-ai/contracts@3.18.6
    - @xpert-ai/plugin-sdk@3.18.6
    - @xpert-ai/server-core@3.9.52

## 3.9.36

### Patch Changes

- 6a51c17: Add a shared knowledge document language hint and bounded, model-free language detection for natural text chunk boundaries. Preserve Auto strategy routing, explicit separators, token limits, and parent-child behavior, and expose the requested and detected languages in chunk previews.
- 95ec638: Add asynchronous knowledgebase automatic tagging with bounded document samples, numbered existing-label classification, strict server validation, model fallback, and idempotent incremental associations. Reuse organization/tenant Tag definitions with knowledgebase-scoped selection and preserve manual labels across concurrent classification and retries. Count explicit knowledge associations in the existing directory and protect referenced tags. Run standalone schema-sync before enabling the new code.
- Updated dependencies [6a51c17]
- Updated dependencies [95ec638]
- Updated dependencies [8402f72]
    - @xpert-ai/contracts@3.18.5
    - @xpert-ai/plugin-sdk@3.18.5
    - @xpert-ai/server-core@3.9.51

## 3.9.35

### Patch Changes

- 7b97fee: Restore knowledge pipeline source selection and previews, refresh documents immediately after saving, and track background processing failures. Persist imported documents and task bindings atomically, and prevent stale failure callbacks from overwriting a newer document execution.
- 4c0f6d5: Authorize published assistant access for technical API principals using their owning user's permissions. Preserve the technical execution identity, file ownership, explicit user delegation, and credential audience boundaries.
- Updated dependencies [3f72082]
- Updated dependencies [7b97fee]
- Updated dependencies [4be390b]
- Updated dependencies [63cd444]
- Updated dependencies [4e8c7ed]
    - @xpert-ai/contracts@3.18.4
    - @xpert-ai/plugin-sdk@3.18.4
    - @xpert-ai/server-core@3.9.50

## 3.9.34

### Patch Changes

- Updated dependencies [d107704]
    - @xpert-ai/contracts@3.18.2
    - @xpert-ai/plugin-sdk@3.18.3
    - @xpert-ai/server-core@3.9.49

## 3.9.33

### Patch Changes

- Updated dependencies [e260743]
    - @xpert-ai/plugin-sdk@3.18.2
    - @xpert-ai/contracts@3.18.1
    - @xpert-ai/server-core@3.9.48

## 3.9.32

### Patch Changes

- Updated dependencies [a86016e]
    - @xpert-ai/plugin-sdk@3.18.1
    - @xpert-ai/server-core@3.9.47

## 3.9.31

### Patch Changes

- Updated dependencies [477b711]
- Updated dependencies [dad112d]
- Updated dependencies [8e63a8b]
- Updated dependencies [1c71b75]
- Updated dependencies [d45a0c8]
    - @xpert-ai/plugin-sdk@3.18.0
    - @xpert-ai/contracts@3.18.0
    - @xpert-ai/server-core@3.9.46

## 3.9.30

### Patch Changes

- Updated dependencies [afb69b7]
    - @xpert-ai/contracts@3.17.6
    - @xpert-ai/plugin-sdk@3.17.6
    - @xpert-ai/server-core@3.9.45

## 3.9.29

### Patch Changes

- Updated dependencies [9e59e41]
    - @xpert-ai/contracts@3.17.5
    - @xpert-ai/plugin-sdk@3.17.5
    - @xpert-ai/server-core@3.9.44

## 3.9.28

### Patch Changes

- Updated dependencies [7b6954a]
    - @xpert-ai/plugin-sdk@3.17.4
    - @xpert-ai/contracts@3.17.4
    - @xpert-ai/server-core@3.9.43

## 3.9.27

### Patch Changes

- Updated dependencies [754866e]
    - @xpert-ai/plugin-sdk@3.17.3
    - @xpert-ai/contracts@3.17.3
    - @xpert-ai/server-core@3.9.42

## 3.9.26

### Patch Changes

- Updated dependencies [fa1306a]
    - @xpert-ai/contracts@3.17.2
    - @xpert-ai/plugin-sdk@3.17.2
    - @xpert-ai/server-core@3.9.41

## 3.9.25

### Patch Changes

- Updated dependencies [612baea]
    - @xpert-ai/contracts@3.17.1
    - @xpert-ai/plugin-sdk@3.17.1
    - @xpert-ai/server-core@3.9.40

## 3.9.24

### Patch Changes

- Updated dependencies [3c16d3a]
- Updated dependencies [747732e]
- Updated dependencies [e44e5bc]
    - @xpert-ai/server-core@3.9.39
    - @xpert-ai/plugin-sdk@3.17.0
    - @xpert-ai/contracts@3.17.0

## 3.9.23

### Patch Changes

- Updated dependencies [57721a6]
    - @xpert-ai/plugin-sdk@3.16.1
    - @xpert-ai/server-core@3.9.38

## 3.9.22

### Patch Changes

- Updated dependencies [b800da5]
    - @xpert-ai/plugin-sdk@3.16.0
    - @xpert-ai/contracts@3.16.0
    - @xpert-ai/server-core@3.9.37

## 3.9.21

### Patch Changes

- Updated dependencies [2f6bf18]
    - @xpert-ai/contracts@3.15.18
    - @xpert-ai/plugin-sdk@3.15.18
    - @xpert-ai/server-core@3.9.36
    - @xpert-ai/copilot@3.9.33

## 3.9.20

### Patch Changes

- Updated dependencies [0a90701]
    - @xpert-ai/plugin-sdk@3.15.17
    - @xpert-ai/contracts@3.15.17
    - @xpert-ai/server-core@3.9.35
    - @xpert-ai/copilot@3.9.32

## 3.9.19

### Patch Changes

- 90a268b: Initialize assistant template prompt workflows as reusable workspace commands.
- Updated dependencies [90a268b]
    - @xpert-ai/contracts@3.15.16
    - @xpert-ai/plugin-sdk@3.15.16
    - @xpert-ai/copilot@3.9.31
    - @xpert-ai/server-core@3.9.34

## 3.9.18

### Patch Changes

- 8a0eba3: Calculate membership points proportionally, constrain tokens-per-point settings to safe presets, expose non-duplicated point usage by runtime organization in Copilot usage summaries, and support tiered model pricing.
- e3d3c26: Add a machine-readable stale steer callback error and close the execution-completion race before channel follow-ups are persisted.
- Updated dependencies [a26a776]
- Updated dependencies [8a0eba3]
- Updated dependencies [5d4a308]
- Updated dependencies [e3d3c26]
    - @xpert-ai/plugin-sdk@3.15.15
    - @xpert-ai/contracts@3.15.15
    - @xpert-ai/server-core@3.9.33
    - @xpert-ai/copilot@3.9.30

## 3.9.17

### Patch Changes

- Updated dependencies [8a46f00]
    - @xpert-ai/contracts@3.15.14
    - @xpert-ai/copilot@3.9.29
    - @xpert-ai/plugin-sdk@3.15.14
    - @xpert-ai/server-core@3.9.32

## 3.9.16

### Patch Changes

- 25664c9: Persist and aggregate conversation task summaries and enable the responsive summary card with resource opening in ClawXpert.
- Updated dependencies [25664c9]
- Updated dependencies [b269a84]
    - @xpert-ai/contracts@3.15.13
    - @xpert-ai/plugin-sdk@3.15.13
    - @xpert-ai/copilot@3.9.28
    - @xpert-ai/server-core@3.9.31

## 3.9.15

### Patch Changes

- Updated dependencies [b8bac1f]
- Updated dependencies [b905a58]
    - @xpert-ai/contracts@3.15.12
    - @xpert-ai/plugin-sdk@3.15.12
    - @xpert-ai/copilot@3.9.27
    - @xpert-ai/server-core@3.9.30

## 3.9.14

### Patch Changes

- Updated dependencies [aa16ee9]
    - @xpert-ai/plugin-sdk@3.15.11
    - @xpert-ai/contracts@3.15.11
    - @xpert-ai/server-core@3.9.29
    - @xpert-ai/copilot@3.9.26

## 3.9.13

### Patch Changes

- Updated dependencies [c9d8401]
    - @xpert-ai/plugin-sdk@3.15.10
    - @xpert-ai/contracts@3.15.10
    - @xpert-ai/server-core@3.9.28
    - @xpert-ai/copilot@3.9.25

## 3.9.12

### Patch Changes

- Updated dependencies [601438f]
    - @xpert-ai/plugin-sdk@3.15.9
    - @xpert-ai/contracts@3.15.9
    - @xpert-ai/server-core@3.9.27
    - @xpert-ai/copilot@3.9.24

## 3.9.11

### Patch Changes

- 7ab7aa1: Add connector contracts, management UI, runtime APIs, and connector middleware support.
- Updated dependencies [7ab7aa1]
- Updated dependencies [121ced0]
    - @xpert-ai/contracts@3.15.8
    - @xpert-ai/plugin-sdk@3.15.8
    - @xpert-ai/copilot@3.9.23
    - @xpert-ai/server-core@3.9.26

## 3.9.10

### Patch Changes

- Updated dependencies [5e553ae]
    - @xpert-ai/plugin-sdk@3.15.7
    - @xpert-ai/server-core@3.9.25

## 3.9.9

### Patch Changes

- Updated dependencies [3249145]
    - @xpert-ai/plugin-sdk@3.15.6
    - @xpert-ai/contracts@3.15.7
    - @xpert-ai/server-core@3.9.24
    - @xpert-ai/copilot@3.9.22

## 3.9.8

### Patch Changes

- Updated dependencies [0473ce2]
    - @xpert-ai/plugin-sdk@3.15.5
    - @xpert-ai/contracts@3.15.6
    - @xpert-ai/server-core@3.9.23
    - @xpert-ai/copilot@3.9.21

## 3.9.7

### Patch Changes

- Updated dependencies [693806f]
    - @xpert-ai/plugin-sdk@3.15.4
    - @xpert-ai/contracts@3.15.5
    - @xpert-ai/server-core@3.9.22
    - @xpert-ai/copilot@3.9.20

## 3.9.6

### Patch Changes

- Updated dependencies [bdcb73b]
    - @xpert-ai/plugin-sdk@3.15.3
    - @xpert-ai/contracts@3.15.4
    - @xpert-ai/server-core@3.9.21
    - @xpert-ai/copilot@3.9.19

## 3.9.5

### Patch Changes

- Updated dependencies [481ffba]
    - @xpert-ai/plugin-sdk@3.15.2
    - @xpert-ai/contracts@3.15.3
    - @xpert-ai/server-core@3.9.20
    - @xpert-ai/copilot@3.9.18

## 3.9.4

### Patch Changes

- Updated dependencies [8fded17]
    - @xpert-ai/plugin-sdk@3.15.1
    - @xpert-ai/contracts@3.15.2
    - @xpert-ai/server-core@3.9.19
    - @xpert-ai/copilot@3.9.17

## 3.9.3

### Patch Changes

- Updated dependencies [c1e4da2]
    - @xpert-ai/plugin-sdk@3.15.0
    - @xpert-ai/contracts@3.15.1
    - @xpert-ai/server-core@3.9.18
    - @xpert-ai/copilot@3.9.16

## 3.9.2

### Patch Changes

- Updated dependencies [6f679b8]
    - @xpert-ai/plugin-sdk@3.14.0
    - @xpert-ai/contracts@3.15.0
    - @xpert-ai/server-core@3.9.17
    - @xpert-ai/copilot@3.9.15

## 3.9.1

### Patch Changes

- Updated dependencies [54cff15]
- Updated dependencies [6978bfd]
    - @xpert-ai/plugin-sdk@3.13.0
    - @xpert-ai/contracts@3.14.0
    - @xpert-ai/server-core@3.9.16
    - @xpert-ai/copilot@3.9.14

## 3.9.0
