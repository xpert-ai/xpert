# @xpert-ai/contracts

## 3.45.0

### Minor Changes

- 241b4bd: Move Assistant settings evolution to the React Workbench View provided by
  `AssistantSettingsViewProvider`. Keep the legacy Angular XpertSettings entry
  points available with deprecation guidance while adding the shared settings
  schema and Workbench View support for prompt, URL and view starters.

### Patch Changes

- eb7cb66: Share the Explore catalog directories between Cloud and Desktop through organization-scoped remote components. Keep the catalog panels in the remote component package and preserve their instances while switching tabs.

## 3.44.5

### Patch Changes

- f1f8c7a: Upgrade the ChatKit UI and types packages to 0.35.1 and refresh the isolated
  application locks for the latest ChatKit release.
- b1ccfee: Open project pipeline business entries in the Assistant Workbench with the resolved View and maximized layout across Cloud and Desktop. Reject legacy pipeline snapshots with an explicit migration message.

## 3.44.4

### Patch Changes

- ce12b68: Expose manual project creation and installed application teams through authenticated AI project routes. Keep the dialog in ChatKit and use the existing Web and Desktop Workbench command only to reopen the originating view after creation.
- e70ee1f: Upgrade the ChatKit packages to 0.35.0 for Workbench view starters, clearer
  project-view access failures, backend error details and active-run controls.

## 3.44.3

### Patch Changes

- 90b8118: Upgrade the ChatKit packages to 0.34.0 for Workbench URL starters, permissioned
  terminal navigation and live subagent transcript updates. Include the new
  conversation recovery and project access behavior in the application images.

## 3.44.2

### Patch Changes

- b8223da: Upgrade ChatKit UI and types to 0.33.1. Match plan approvals to their tool calls,
  keep Workbench recovery available after project access is denied, and refresh
  stale widgets without interrupting an active reply.

## 3.44.1

### Patch Changes

- 84c4161: Upgrade the shared ChatKit packages to 0.33.0. Users can follow the assistant's
  default model and preview project setup before creation. Deploy the matching
  project APIs and enable the Office preview views for document previews.
- 9865f01: Declare application system integrations, configure knowledgebase parsers during setup, and add workspace permissions, member lookup, and `workspaces` volume catalog support to plugin runtime capabilities.

## 3.44.0

### Minor Changes

- bfe33bc: Add a dedicated ResourceCard Action Gateway and plugin handler registry. Resolve persisted personal and group cards before executing declarations, protect human review confirmation with single-use grants, and persist encrypted, idempotent receipts. Remove the group-specific card routes. Widget actions and Workbench view actions keep separate boundaries.

  Roll out the matching ChatKit types, UI and client SDK together. Run the schema gate before enabling the API. Deploy action providers only after the new host is active.

### Patch Changes

- edd5e08: Update the shared ChatKit packages to 0.32.0. Workbench now retains drafts and
  selections when views reopen and offers recovery for stalled conversations.
  Resource cards can use the server action gateway to refresh, quote, review and
  confirm actions. Deploy the matching API with Cloud to enable these actions.

## 3.43.1

### Patch Changes

- 3693b29: Let capability providers supply localized examples, usage notes and related capabilities. Browse these by purpose in Assistant settings without changing the draft.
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

## 3.43.0

### Minor Changes

- e82a6fa: Return persisted Project Pipeline error and end events to the initiating Assistant conversation, independently notify the initiating account, and expose authorized read/present tools for committed output references. Background delivery shares existing thread admission, preserves user stops and credential audiences, and reconciles durable execution identities without replaying uncertain turns.

  Centralize cumulative user-notification protocol profiles and client preference order in a shared contract. Use versioned names across the server, Web and Desktop; preserve existing wire profiles and notification behavior while adding v4 pipeline events. Replace feature-named Accept exports with USER_NOTIFICATION_ACCEPT_V1 through USER_NOTIFICATION_ACCEPT_V4 and the current USER_NOTIFICATION_ACCEPT default.

### Patch Changes

- fd30d53: Add trusted installed-plugin background operations using existing sandbox managed services. Revalidate user and installation ownership, preserve original process receipts, atomically claim each launch before checkpointing, and reconnect for observation and cancellation without replay. Private files remain an independent optional provider capability.

  Allow managed-service conversation references to be null for independent operations; preserve ordinary conversation behavior and reject absent conversation parameters before ORM access. The existing ordinary-table synchronization relaxes the constraint without changing ownership or conversation cascades.

  Isolate plugin-operation workspaces, apply user storage budgets, and block anonymous access to the new subtree, including symlink targets. Account storage, login protocols and Coding business logic remain in plugins.

## 3.42.0

### Minor Changes

- 67da3df: Add portable application notification channel declarations and installation-owned settings. Expose the string-keyed channel decision intake capability for authenticated transport adapters without requiring an Assistant event binding.

  Keep host integration permission resolution independent of plugin-local adapters that reuse the public service token.

- 67da3df: Add independently registered notification channel providers with host-bound recipient access and portable configuration forms. Use versioned channel settings and channel-neutral decision evidence; retain transport ownership in plugins. Deploy the host, clients and provider plugins together and apply the notification provider migration before enabling workers. The new action callback capability is `platform.notifications.channel-decisions.v2`.

  Reuse BaseStrategyRegistry for notification discovery and lifecycle, preserving package-independent channel IDs. Keep NamedProviderRegistry's owner-qualified naming contract unchanged.

### Patch Changes

- 782db84: Expose scoped execution activity timestamps and a separate inactivity assessment without rewriting execution status. Record tool admission and captured reply-event times in existing receipts and display snapshot JSON. Assess 15 minutes without activity events as no recent activity; new replies/events update the display and preserve one continuous execution span. Share semantic state colors and keep unavailable timestamps explicit.
- 782db84: Assess execution activity at sampling time independently of the timeline cutoff, preserving completed intervals and recovery after new activity. Batch scoped receipt and ancestry aggregation to avoid repeated scans, and open unlinked records by execution ID without broadening their query scope.

## 3.41.0

### Minor Changes

- 9671c8f: Respect provider-declared separate approval and publication in Evolution review forms and change details. Approval records the decision without publishing; authorized users publish or retry afterward without approving again. Preserve existing combined version-write actions and staged-release packaging.

  Expose the typed UI policy and localized guidance, with neutral fallback text when the provider supplies no guidance. Keep provider presentation failures from triggering automatic publication, and retain server-side authorization and release checks.

- 16f203e: Add immutable skill-package foundations: extract allowlisted runtime files from exact Git commits, verify file and package digests, and store snapshots under the current tenant and organization. Extend the existing skill-source provider contract with optional version-control operations, reusing its scoped registry and plugin lifecycle for skill evolution. Compose the GitHub transport into the existing GitHub source provider and add a Gitea source with self-hosted HTTP(S) configuration, discovery, installation, immutable reads, idempotent candidate/PR creation and merge verification; sources without the extension retain their discovery and installation behavior. Check capabilities before candidate writes, preserve ancestry and executable modes, and verify reviewed heads and merge provenance. Normalize legacy GitHub candidate receipts into repository-scoped change request references. Governance registration, publication and Project adoption are integrated in subsequent changes.
- a6558af: Expose typed pipeline participants and business outcomes through the existing subject resolver. Keep historical responsibility facts distinct from current account metadata and hide configuration choices from read-only viewers.

  Add a shared command for HTTP and Workbench responsibility updates, scoped to the authorized Project and current round. Domain adapters retain responsibility for eligibility, revisions, idempotency and audit records; configuring a participant does not execute work or grant approval.

- 21f17b1: Add scoped conversation trees and delegated execution history to Project views. Resolve exact execution navigation through current access checks, retain directory and pipeline presentation state, and keep delegated outcomes distinct from business acceptance.
- d60bde8: Deliver typed nonterminal runtime diagnostics to the original caller with separate durable claims, preserve group continuation ownership, and authorize control of one existing Project task execution.
- 4d266aa: Define shared skill source, immutable version binding, feedback, evaluation and delivery contracts, and expose separate engineering and Workbench-management runtime capability interfaces for the skill engineering plugin. Keep publication, Project adoption and verified outcomes distinct; validate candidate paths, feedback references and explicit delivery retries at the input boundary.
- 07956d9: Submit skill candidates and feedback links atomically before dispatching Evolution evaluation. Execute immutable skill packages through the sandbox job contract under the independent evaluator's current identity, keeping expected answers private. Separate review and publication authority and publish only approved GitHub or Gitea packages whose merged bytes match the evaluated candidate, with idempotent receipts and explicit Project adoption.
- 59f270e: Allow an assigned independent reviewer with current engineering Project access to freeze private skill evaluation criteria through the default authenticated API. Serialize freezes with candidate edits, preserve immutable suites and idempotent receipts, and return the resulting revision without exposing inputs or expected answers in skill metadata or Agent workareas.

### Patch Changes

- 91d7767: Load ClawXpert recommendations by configured plugin template ID and show cards while their workspace toolsets are checked.
- 199a679: Add typed CLI authorization interactions and login lifecycle references. Codex profiles declare the structured account login protocol for their supported versions. Interaction data contains only bounded user prompts and excludes credentials and raw process output.
- a980047: Add an EmbeddingMigration notice and save confirmation to knowledgebase model settings when the model name changes. Provider-only changes persist the selected connection and reuse the existing index, with a dimension compatibility check. Keep saved migration targets out of unrelated settings updates and preserve the existing rebuild status and retry flow.
- 2d4cf18: Allow managed applications to select an existing model connection explicitly and configure an Agent vision fallback independently of knowledge-resource parsing. Apply these bindings during installation and explicit platform model adoption, preserve configured instance fallbacks during template refresh, and route explicit image requirements to a capable configured fallback before retrying the primary model.
- 6f0d06b: Expose localized middleware tool titles in authoring previews and render them in Assistant settings and Studio. Preserve callable tool names and fall back to them when a display title is unavailable. Cover all skill engineering and feedback tool titles in both Chinese and English.
- 4fb8f50: Allow tools to declare localized action titles derived from participant-visible input. Retain the title across events for the same execution and tool call, including events with image attachments. Preserve existing title fallbacks when no valid action title is available; optional display callbacks do not grant access to private tool data or interrupt execution.

## 3.40.0

### Minor Changes

- e39193c: Attach validated skill usage metadata to the existing read tool completion and hide legacy metadata-only skill cards without losing provenance. Preserve existing Computer/Dashboard categories and Widget, MCP, search, retriever and Canvas behavior.
- 7036731: Allow tool-owned public presentation policies to opt into validated immutable image attachments. Publish these references on normal tool lifecycle events without exposing private artifact payloads or image bytes.

  Keep cached presentation declarations scoped to the execution, call ID and tool name so reused call IDs cannot inherit another execution's image opt-in.

- 2e24728: Assign human pipeline gates to organization accounts, user groups, or project roles in Web and Bosi application settings. The platform resolves eligible accounts for personal notifications and verifies current membership before accepting a decision. Existing applications can retain their saved user assignments.
- 48df540: Add tool-owned activity and target declarations, bounded participant-visible tool events, and authorized immutable detail snapshots. Skill, Sandbox Files and Shell tools provide descriptive activity metadata without changing model results, skill usage records or existing Computer result components.

  Coordinate publication with the ChatKit shared protocol, Xpert SDK tool-detail API and ChatKit UI release.

- 05e4a0b: Support archiving and restoring side chats through authorized thread metadata updates. Delete a side chat and its message-edit branches atomically while preserving main and sibling conversation history, rejecting active threads and independent child branches. Add localized validation errors and HTTP, lineage, and PostgreSQL regression coverage.

### Patch Changes

- 9046284: Explain when an account can access an organization but has not joined it as a member. Preserve group authorization, show a clear sidebar notice with a refresh action, and pause automatic group-list retries until the user checks again.
- eaa6101: Upgrade ChatKit to 0.30.0 across Cloud, Bosi Desktop, server contracts and the
  draft plugin. Include semantic tool timelines and image previews, side-chat
  lifecycle menus and numbered titles, improved Workbench tabs and launcher,
  and stable hosted-session renewal. Keep workspace and all deployment locks
  aligned with the published packages.
- e4ac458: Allow platform-managed project pipelines to omit the run timeout or specify any positive safe integer in minutes, including approval periods longer than 30 days. Bindings with an explicit timeout retain their original deadline.

  Make the maximum number of business rounds optional. An omitted ceiling allows additional rounds and subsequent runs on the same instance. Explicit ceilings still apply cumulatively.

## 3.39.0

### Minor Changes

- 8529cf0: Let Assistant capabilities declare existing workspace MCP connections by an opaque binding key and required enabled tools. Resolve authorized connections during setup, preview and installation, track graph ownership for disablement, and recompose saved selections before replacing an installed Assistant's base draft.

### Patch Changes

- 261e450: Upgrade ChatKit UI to 0.29.0 with Xpert SDK 0.30.0, retaining the compatible
  0.28.0 Angular, Web Component, shared runtime and type packages across Cloud,
  Bosi Desktop and server contracts. Route writable spreadsheet files to installed
  editor plugins and include follow-up recovery fixes, with consistent dependency
  versions across workspace and deployment locks.
- fd1ddcd: Show ordinary tool inputs, results and errors in live chat and conversation history by default. Tools with a public presentation declaration continue to publish only their selected details.
- c00d8c1: Allow artifact types to opt authenticated share viewers into downloading generated files.
- 8295c71: Require an explicit runId for pipeline cancellation instead of expectedRevision. Pin the confirmation dialog to the observed run, preserve authorization and request idempotency, and report a historical run's terminal state without touching a newer run. API and UI consumers must update together; revision-only cancellation requests are rejected. Retry and next-round revision checks remain unchanged.
- 426a843: Preserve committed task receipts after partial batch creation and expose task hierarchy, current revisions and authorized review modes to coordinators. Distinguish missing reports from invalid references, stop repeated pending-report reads only when durable delivery targets the current conversation, and retain independent work and result resumption. Keep decision references consistent with transactional task state so completed tasks do not invite another acceptance or rework decision.
- d15d7e6: Give new side chats independent titles with explicit default, generated and manual ownership. Seed a first-question label and optionally summarize the side question and reply using the Assistant's title model. Atomically preserve manual renames and completed titles; never overwrite the shared conversation or inherited graph title. Retain legacy labels whose ownership is unknown.
- 4c9e182: Expose workspace file views as a platform capability so installed editor views
  can open without requiring file tools in the Assistant's middleware.

## 3.38.1

### Patch Changes

- 338aa7c: Use ChatKit types 0.24.1 and UI 0.27.1 to keep background activities such as title generation out of live and reopened conversations.
- a98f2e2: Support organization-owned application setup, published role bindings, and in-place completion of existing installations.

## 3.38.0

## 3.37.2

### Patch Changes

- ddeee0f: Update ChatKit shared types to 0.23.1 and UI to 0.26.1, keeping workspace,
  API, Web and Desktop dependency locks aligned with the latest stable releases.
- 7426cdf: Rotate bounded thread-maintenance scans independently and isolate per-thread failures. Persist actual tool exit times and reconcile interrupted tool projections from matching execution receipts while retaining outputs and historical timing uncertainty.
- 14635d6: Align controlled Handoff producers and workers with admitted queue contracts. Persist fenced callback receipts and safe publication diagnostics, preserve uncertain outcomes without replay, and provide scoped evidence-based recovery for historical callbacks.

## 3.37.1

## 3.37.0

### Minor Changes

- 50dd6cf: Let tools declare which inputs, outputs and errors conversation participants can see. Application users can see the registered tool name, icon and declared details without assistant configuration permissions. Live updates and conversation history use the same tool message, while the model receives the full tool result.
- 793e1f4: Carry declared Artifact icons and rendering families through catalog metadata so resource lists can display explicit type icons. Keep the shared icon schema composable while preserving required output fields in published declarations.

### Patch Changes

- f417c34: Upgrade ChatKit UI to 0.26.0 and shared types to 0.23.0, with compatible Angular,
  Web Component and Web Shared packages. Bring compact file resource cards,
  document plugin navigation and published child-assistant tool details to Cloud
  and Bosi, keeping workspace and deployment dependency resolutions aligned.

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

## 3.35.0

### Minor Changes

- 6b9b857: Add a host-owned Project Pipeline node for approved plugin archive installation. Capture exact human-gate input evidence, reauthorize the publisher on recovery, and keep bounded MCP test access separate from deployment.
- 5bfc27b: Allow signed-in Project managers to raise an existing Pipeline native-model token ceiling through an audited, revision-checked and idempotent management API. Preserve historical usage, unknown reservations, call limits and decisions, and apply the effective ceiling to admission and status reads. This budget covers host-native LLM requests with persisted Pipeline ancestry; it does not cover Computer CLI usage or unrelated coordinator continuations.
- 1e59570: Separate ordinary execution duration from the tenant ceiling while preserving explicit legacy policies. Pin grants to a bounded requested duration, keep lease periods within that duration, and expose the remaining authorization lifetime for trusted launchers.
- 608ce5f: Track host-verified archive provenance separately from client source configuration. Serialize duplicate/replacement decisions under the plugin store lease, reuse matching immutable installations without reloading, and repair missing package directories from the same approved archive. Keep configuration edits separate and return installation targets without claiming runtime convergence.
- eb44fd1: Share Project configuration between Cloud and Assistant Workbench through a portable view with scoped member, skill, connector and automation editors. Keep project access, configuration revisions and task run-as consent in the owning services, and launch OAuth using short-lived single-use browser tickets.

  Expose configuration operations through a View-independent ProjectConfigurationApi with trusted actor/project scope and concrete business methods. Keep View action parsing inside the independently registered configuration plugin module.

- 8a639bb: Define execution review, pinned review subjects, structured findings and rework references for Project tasks. Reuse ProjectTasksApi for scoped, read-only acceptance receipts; keep the passing execution-review requirement in the Coding Project plugin. Validate safe relative candidate and evidence paths without imposing Computer snapshot directory exclusions on generic task reports.
- 674b534: Add schema-defined, non-secret Project type configuration with scoped access, revision-checked updates, and a managed database migration. Expose the effective task duration within tenant execution limits and preserve configuration defaults separately from saved overrides.
- bd53631: Add a host-only command for verified plugin archive installation and inspection, and enforce restart authorization inside the serialized installation decision.

### Patch Changes

- c238eb6: Update the coordinated ChatKit packages for shared resource navigation, provider icons, editable prompt drafts, and Remote View OAuth popups. Align the workspace, API, Web and Desktop dependency locks with the published release.
- 7c65f33: Add the optional Scheduler Assistant capability. Users and agents can schedule a recurring difference check in the current branch, a selected accessible conversation, or a new chat on each run. The monitor retains its interval and difference history across runs.
- b0ef7bf: Preserve required plugin deployment request and receipt fields in published TypeScript declarations so the Coding Project plugin compiles in the API image.

## 3.34.0

### Minor Changes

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
- e31bdce: Distinguish partial and final group replies with an explicit replyStage. Only a committed final tool reply completes the sender's answer and suppresses the last automatic answer for the same request. Preserve progress, collaboration, retries and legacy final-reply semantics.
- d500d54: Define fixed-version group resource grants, references, bounded analysis policies and Workbench navigation contracts. Add opt-in artifact type validation, optional Artifact Type analytics bindings and query-provider sharing checks and a typed grant-management capability for external authoring plugins.

  Keep source and runtime Project identities separate, and defer the legacy short-ID generator until first use so importing shared contracts remains compatible with embedded View CSP. Runtime authorization, query execution and client workflows follow in separate changes.

- 58f86f3: Allow resource type providers to declare public icons and carry them into authorized group resource navigation cards. Keep legacy links compatible and retain live authorization when opening.

### Patch Changes

- 3c37f0f: Support native Windows PowerShell commands in Bosi with platform discovery, Windows working directories, per-command approval, and Job Object supervision for cancellation and descendant completion.
- fc9bd43: Export Desktop's voice control and unread Assistant summary types from the public contracts entry point. Use package imports throughout Desktop instead of reaching into contracts source files, including notification parsers and Assistant ordering.
- 23d499f: Show authorized public group messages, participant filters and causal reply relationships in Conversation Map. Keep private Assistant execution records separately authorized and add a current-group message navigation target.

  Unify direct and group conversation map projections, typed relationships, paging and capability-driven shared views.

- 591a751: Limit group Composer Project type choices to the Assistant's configured type. Derive group Project creation and binding validation from the primary Assistant, reject mismatched types, and retain general Project compatibility for Assistants and legacy Projects without an explicit type.
- 0e41849: Keep group Projects independent by default and require explicit consent to reuse a Project used by another group. Filter discovery by usage, primary Assistant type and Project management rights before pagination; serialize cross-group binding attempts and require Composer selections to use the group binding flow.
- d3523eb: Reject group sends that target Assistants requiring an unbound Project before persisting messages or delivery receipts. Return a typed `GROUP_PROJECT_REQUIRED` error with the affected participant IDs, while preserving accepted-message retries and allowing the original request after Project binding.
- 04954f6: Scope decorated Tool component keys to their owning plugin. Reject conflicting root-module provider declarations before Nest construction and report the failed plugin without blocking healthy platform traffic. Keep deployment convergence strict and preserve artifact identity, lease and recovery fences.

## 3.33.1

## 3.33.0

## 3.32.0

### Minor Changes

- e7b2da6: Add user-group and direct-user business-area grants with consumer, publisher and domain administrator roles. Explain effective grant sources, apply live membership revocation, and authorize published Assistant consumption independently from workspace authoring.

### Patch Changes

- a35bd1f: Carry validated public provider diagnostics through Analytics discovery, queries and Agent tool messages with execution correlation. Preserve unknown-error redaction and revalidate access before exposing provider causes.
- 56c6c5e: Clarify model connection disable counts with tenant-scoped reference details, distinct current resources, historical records and explicitly unresolved JSON/snapshot matches. Identify blocking default settings, preserve configurations and the existing disable prerequisite, and provide matching English and Chinese explanations.

## 3.31.0

### Patch Changes

- 3f43604: Reuse each published Assistant's technical account for background execution. Keep Assistant identity and resource checks in server-ai while managed queues restore generic account identities. Preserve human configuration and approval permissions, existing View identity and audit mechanisms, and model access and billing boundaries.
- 7895e19: Keep saved embedding targets visible independently of active vector indices. Enforce model batch limits at the host boundary, expose rebuild errors and batch correction in the current knowledge settings dialog, and retry the saved target without replacing active vectors before success. Protect rebuild state from configuration readback and cover failure, refresh, retry and stale-task isolation with nonempty embedding inputs.

## 3.30.2

### Patch Changes

- 6296d57: Allow administrators to delete disabled model connections after clearing current business references. Recheck scope, permission and dependencies on deletion, purge connection credentials and custom models, preserve historical usage and identity, and prevent restoring deleted connections.

## 3.30.1

## 3.30.0

### Minor Changes

- d573a89: Allow Analytics Definition owners to publish or revoke organization visibility for immutable script and declared-file snapshots. Keep private source restrictions in discovery and revalidate the current viewer's upstream access on execution.

  Support provider-opted-in repair of legacy Artifact file bindings when sharing, validating source identity, every saved payload and existing link policy while preserving ownership and versions. Report unavailable authenticated presentation support separately from missing or inaccessible content.

- 785f4db: Add a Growth tree view to Conversation Map for discussion forks, Agent delegation, and recorded tool activity, with tapered branches, a floating activity inspector, and centered canvas fitting. Unify map perspectives under one tab and add searchable project and conversation selectors with server-side pagination and cached scroll positions. Preserve authorization and historical snapshot boundaries, and provide English and Chinese feature guides.
- fa765b0: Manage model providers through named connections, typed model catalogs, compact configuration dialogs, and an inline plugin marketplace. Keep connection identity and model type visible in Assistant selection and membership configuration.

  Separate default model purposes from provider connections, add defaults for common media and retrieval model types, and migrate valid legacy defaults without changing credentials or existing Assistant bindings. Retain compatibility reads for unmigrated defaults.

  Add previewable, reversible bulk model replacement for editable Assistant drafts, and validate destination parameters when switching models so incompatible settings are not retained.

- d7ce6da: Add explicit tenant integration grants for selected or all organizations, separated into configuration, invocation, and Assistant binding purposes. Enforce the same policy during discovery and runtime consumption without exposing credentials or widening management access.

  Provide tenant authorization controls, scope labels, and disabled unavailable selections in Cloud. Supply the persisted Assistant scope when publishing triggers, and expose usage-aware integration reads to plugins.

  Coordinate deployment with the WeCom plugin update for xpert-ai/xpert#1269. Apply the integration sharing schema through the normal schema-sync deployment gate; existing tenant integrations remain private until an administrator grants access.

### Patch Changes

- f5eec71: Include authorized conversation metadata in thread reads and message counts in activity snapshots so ChatKit can reuse its history baseline. Reuse ChatKit's loaded context in the Cloud host instead of fetching messages again. Read task summaries without synchronous legacy backfill writes and cache unchanged message projections by caller and message revision while rechecking file relations.

## 3.29.1

### Patch Changes

- ccc040b: Disable Assistant maxConcurrency customization and omit it from LangGraph execution. Retain the deprecated type field for plugin and external-template compatibility, accepting it without errors and silently ignoring it. Remove it from built-in templates and strip legacy values when saving drafts or publishing Assistants. Resolve approval tool calls by checkpoint identity across trailing tool results and repeated tool names, and distinguish unfinished work from approval stops.
- a870de9: Allow channel plugins to supply stable chat source identifiers through the shared TChatFrom and RunSource contracts without adding each provider to the platform's literal list. Accept nonempty producer identifiers in handoff routing configuration while preserving exact source, tenant, and organization matching. Keep legacy source values and persisted conversation attribution unchanged, and let the agent chat dispatch contract inherit the shared source type. Existing channel plugins require no payload migration; new plugins need the updated contracts when compiling. Source attribution remains separate from execution identity and authorization.
- 1f1c7b7: Explain unavailable plugin marketplace details without assuming that a package is nonexistent or private. Preserve structured lookup errors, localize access and availability guidance in English and Chinese, and offer retry for transient failures while keeping navigation back to the marketplace available.
- 5449238: Reset generation parameters when changing model identities while retaining client retries and same-model overrides. Preserve numeric input drafts and commit edits before saving. Persist explicitly cleared optional parameters without restoring defaults or sending them in provider requests, including ModelExecution snapshots and native protocols.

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

- b459105: Preserve new messages sent after interrupted tool runs by checkpointing input identities and committing their consumption with model history. Keep new Send, checkpoint Resume/Retry, and tool/model loops distinct; preserve completed tool results and record unknown outcomes for missing results without rerunning old tools. Add graph-level regression coverage for interruption, repeated input text, recovery, middleware, and delegated input scope.

## 3.28.0

### Minor Changes

- 4995ec0: Publish the shared Computer Codex isolation-policy contract, launch-conflict and environment-unavailable errors, and matching metric events. Update bundled cloud-coding guidance and Codex profile revision 7 to inherit the host policy and distinguish model availability from command readiness.

  The managed Computer launcher, command preflight and seccomp changes are implemented and released by Xpert Pro; this shared-package update alone does not add those runtime capabilities to an OSS installation.

- 1c7c7dc: Preserve validated, non-secret Assistant model parameters through delegated execution grants and model construction. Apply supported request overrides before provider defaults, normalize output-token aliases, and retain host-owned retry and authorization controls. Map native protocol settings explicitly and reject incompatible parameters instead of silently dropping them.
- 15e3ad0: Preserve durable MCP control delivery and checkpoint tool identity across replicas and input continuation. Keep task receipts separate from business output, complete official recovery migrations, and verify the full Assistant/Pipeline-to-Sandbox chain with independent processes and storage.

  Require actual AssistantTask settlement evidence before Pipeline cancellation completes, and register the control entities in the official schema catalog.

- b21c640: Persist MCP execution ownership before sending work, redeliver original-generation control and retain settlement until handlers and attached work actually finish. Add a negotiated control receipt, unique task admission, non-replaying input continuation, and conversation pause/termination bridges. Include conservative migration for legacy tasks.
- 4820bf3: Add pinned runtime host/generation targets, descendant completion evidence, original-host control compensation, and a shared process supervisor. Legacy receipts remain unconfirmed; unsupported supervision cannot release controlled work.
- 47c4d17: Bind Sandbox jobs and host callbacks to durable execution generations. Redeliver original-target control, retain capacity until runtime and attached work actually settle, prevent implicit replay, and support explicit retries of settled generations. Add provider evidence and conservative legacy migration.
- f9b312a: Add a Project-scoped content catalog with explicit model and edit-protocol compatibility, editor preferences, safe source fallback and revision-bound search projections. Resolve stable catalog identities to authorized plugin selections, permit on-demand Project editor discovery independently of Assistant tools, and authorize Project-owned Artifact drafts through current member rights.

  Provide a reusable Assistant capability composition helper. Preserve unacknowledged and offline collaboration updates across reconnects, invalidate pre-archive CAS revisions on restore, and admit direct chat runs before persisting recovery checkpoints. Requires coordinated host, SDK, ChatKit and resource-plugin deployment.

  Keep failed collaboration projections retryable: reject failed queue attempts, recover stale durable checkpoints after restart, and replay only the latest active document state without requiring an open browser.

  Return explicit access/unavailability errors for stale client actions after a resource provider is uninstalled, while preserving authorized read-only source backups.

  Reuse the shared I18nObject contract for content type and implementation labels instead of introducing a separate mandatory bilingual shape.

  Persist credential-free, immutable create/copy intents and recover them after restart. Reconcile source projections and notify knowledge observers using current Project membership and Assistant access. Add revision-checked Artifact draft recycling that revokes shares atomically; restoring a draft never republishes previous links. Apply `20261026_content_operations.sql` before enabling the maintenance worker.

- a724133: Expose a versioned public thread control view backed by durable execution evidence. Keep accepted cancellation pending until owned work settles, gate recovery/input actions, and whitelist public run-control fields.

### Patch Changes

- 4a22aea: Reconcile persisted plugin restart failures against the current server generation, retain operation identities across failures, and isolate browser state by authenticated scope. Fence restart publication atomically so stale tabs cannot replace newer desired plugin versions. Preserve exact runtime admission checks and server-owned setup activation.

  Separate browser persistence, schema validation, and restart reconciliation policy. Report invalid or unavailable storage explicitly, preserve in-memory state when persistence fails, and verify scoped records before removing legacy cache entries during migration.

## 3.27.0

### Minor Changes

- 52a3241: Let Assistant capability providers explicitly opt into parameter-free creation switches through supportsQuickCreation. Cloud discovers these options from the server instead of hardcoding Project management, so Spaces and future plugins can participate without bespoke UI. Preserve model authorization, existing capabilities and revision-checked composition; apply and save all selected capabilities before publication.

## 3.26.2

### Patch Changes

- 389933d: Require pipeline templates to declare their supported application and project types. Filter the configuration catalog and enforce the persisted project type when saving configurations and starting runs, so templates cannot execute in unrelated projects.

  Upgrade pipeline contributions together with the host and create compatible configurations for typed projects; legacy definitions without an explicit project type are not implicitly accepted. Preserve runtime scope in the remote-view preview host for realistic plugin verification.

  This release intentionally remains on the 3.x patch line. Before upgrading, add
  explicit `projectTypes` declarations to existing pipeline contributions and saved
  templates. Older templates are rejected; no compatibility fallback is provided.

- 32d695d: Withdraw API replicas from readiness-aware ingress before draining, refresh plugin admission independently of rollout bookkeeping, and expose validation and lease diagnostics. Preserve structured runtime errors in Desktop with bounded recovery for safe requests and clear recovered session errors. Compose deployments must route all API ingress through the new readiness-aware gateway.

  Give admission monitoring an independent provider lifecycle, validate a configurable ingress propagation budget, and distinguish runtime completion from ingress acknowledgement.

  Keep authenticated readiness independent of tenant settings, bound Redis cache reads and writes with database fallback, and stop queuing cache calls while timed-out operations remain pending.

## 3.26.1

### Patch Changes

- c553b26: Introduce one canonical Analytics source model and runtime for database connections, versioned Definitions and Artifacts. Add scoped configuration management and settings UI, and restrict DataSource Types to real database drivers. Remove versioned protocol adapters and migration inventory. Analytics plugins and saved documents must use the canonical source envelope; this release intentionally does not decode historical Bindings.

  Use the shared JSON Schema form and Zard controls for Analytics settings, including nested schema references, union choices and JSON values. Fix the settings navigation icon.

  Add scoped Agent definition authoring, provider inspection/preflight, and retry-safe immutable registration. Make Analytics settings a management-only surface.

  Resolve unnamed MCP servers consistently between automatic definition discovery and the MCP runtime, and reject ambiguous normalized server identities.

  Explain duplicate-grain validation failures to Agent tools without exposing upstream errors, enabling repair of search-result tables that contain multiple snippets per URL.

- d55c27c: Use an empty configuration only when middleware options are omitted across tool preview, testing, execution and View runtime resolution, including previously published Assistant nodes. Preserve explicit invalid values for provider validation and keep runtime node context consistent without rewriting saved graphs.
- 37ae32f: Centralize GitHub App settings in system integrations, including App slug and protected credential fields. Reuse the built-in integration read permission service for signed callbacks, with tenant-only integration selection and secret-preserving partial updates.

  Add an optional integration.readConfiguration(id) capability bound to the plugin scope by the host. Validate tenant, organization and declared integration access inside the capability; system configuration resolves in the Default tenant without request context. Keep existing runtime read APIs compatible and keep PluginContext free of configuration storage details.

  Return a client validation error for invalid plugin configuration without exposing rejected configuration values.

  Add a validated, provider-independent workspace Connector command contract with optional authentication-method and system-integration constraints. Resolve capabilities from Connector declarations for both OAuth and API key methods, pin the host-owned dialog, and reject conflicting active or pending shared connections. Keep provider-specific policies and error guidance in plugins.

  Keep narrowly scoped login and plugin recovery routes reachable through their existing authentication and authorization guards when plugin version drift makes the runtime unready. Continue fencing business traffic and all new requests during shutdown drain.

  Move GitHub System Integration into the automatically loaded built-in plugin. Register its metadata and configuration handling through IntegrationStrategy, add a generic prepareConfig hook, and preserve existing integration IDs, provider keys, OAuth-only settings and saved secrets.

## 3.26.0

### Minor Changes

- 23b505e: Allow side chats to fork the latest sealed assistant reply while the source keeps running. Validate and copy pinned root, subgraph and ancestor checkpoints without pending work or live Goals. Reuse the created thread when a request is retried after the source advances.

  Expose the same behavior from Conversation Map and return a localized explanation when no sealed reply is available. Keep bodyless legacy copies idle-only and preserve historical input editing. Shared checkpoint references remain a separate, unimplemented architecture proposal.

### Patch Changes

- f0590e2: Upgrade ChatKit dependencies to 0.17.0, including the UI's Xpert SDK 0.15.0 dependency, and align workspace, API, Web and Desktop lockfiles.
- d3ad3a5: Refresh the Cloud assistant sidebar after successful template installation. Preserve installation history while reporting current target availability, disable opening deleted or inaccessible assistants in Cloud and Desktop, and clear stale opening errors when starting another installation. Keep interrupted-request recovery and idempotency intact.

## 3.25.0

### Minor Changes

- 3e0460d: Align the core platform packages on a shared release line. API, Cloud, Contracts, SDK and server foundations move together to the next minor version.
- babce0b: Return typed errors for disallowed or unavailable Assistant model selections. Preserve failed execution and thread error details while releasing the run claim after admission rejection.
- 854a4c0: Expose optional business-task concurrency policy on Project type declarations and
  their catalog. Entity-backed applications enforce it in business dispatch and
  claim services; generic Agent execution and model configuration are unchanged.
- 1b5096f: Validate provider credentials before saving by reusing model discovery when supported, or by testing a user-selected model or endpoint. Expose an optional SDK validation policy and typed preview API, show discovered models and actionable authentication errors, and repeat validation on save without persisting the test target.

### Patch Changes

- c2b52ba: Allow published Assistants to continue after ordinary plugin version or resource definition changes, with non-blocking update recommendations. Preserve exact installation snapshots, explicit template version requirements, scoped dependency availability and ownership, immutable artifact integrity, and actionable runtime errors.
- ba77738: Allow compatible ChatKit patches within the current minor line and provide an explicit dependency refresh command that keeps workspace and deployment locks aligned. Docker builds continue to use frozen locks.
- 0f55121: Preserve explicitly declared streaming tool calls when converting legacy custom model settings. Share the conversion between model catalogs and execution admission, keep saved model configuration features authoritative, and require a separate explicit declaration for multi-tool-call support.
- 8a0c256: Expose configuration tabs for existing MCP Publication plugin sources, rendered from each bound provider's `configSchema`. Preserve schema UI metadata, mask saved secrets and reject stale saves without changing ordinary toolset registration or installation.

  Allow native providers to validate connection values before persistence. Preserve array secrets by their source reference when entries are moved or removed, and reject ambiguous or mismatched references. Avoid eager tag joins when locking connection rows on PostgreSQL.

  Allow administrators to delete disabled MCP services after confirmation, clearing publication records and installation references while retaining source plugins and tools. Removing shared-service admission in an organization only removes that organization's access and records.

## 3.23.0

### Minor Changes

- c4f9bb3: Add organization member sharing and scoped user-group authorization for Assistants. Separate resource sharing from organization group management, enforce active organization membership and runtime-only grants, and keep access changes consistent across published versions.

  Use the existing Zard UI theme for the sharing page and hide group authorization when the account cannot view organization user groups.

## 3.22.0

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

- 94dd967: Run one-click official Agent plugin imports as background jobs so large catalogs no longer keep a single HTTP request open. Persist progress per tenant and organization, show incremental results, and resume the same Git snapshot after page reloads or API restarts without repeating completed imports. Duplicate requests reuse the running job, and partial package failures remain visible.
- 616bab6: Add an optional group identifier to the Workbench runtime scope and resolve group views through the authorized group context API. Keep views bound to the resolved Assistant and conversation, ignore stale responses when switching groups, and avoid falling back to personal views while group context is loading.

## 3.21.3

### Patch Changes

- 3b7f2cd: Extend the existing api_key table and authentication flow with USER-bound personal keys in account settings, with one-time secret display, hashed storage, expiration and revocation. Use the same endpoints and authentication flow as existing API keys, restoring the personal key's human owner and current permissions. Preserve ordinary login-only management endpoints and the existing resource-key and ChatKit session flows; no personal-key-specific route opt-in is required.

  Instances that tested the separate-table draft can preserve those credentials with the one-time `packages/server/src/api-key/personal-api-key/migrate-personal-api-keys.sql` script after schema synchronization.

## 3.21.2

### Patch Changes

- f60db7b: Exclude expired and unready replica registrations from plugin rollouts, validate returning replicas before admitting traffic, and restart one candidate at a time. Preserve healthy peers on failure, add bounded plugin startup diagnostics and an event-loop-independent watchdog, and restore verified last-known-good plugin configurations without retrying failed recovery indefinitely.

  Protect the last healthy replica unless an authorized operator explicitly permits downtime. Pin replacement admission to the active generation's cumulative plugin manifest so queued updates cannot block the current rollout or inherit outage consent.

- 558b1cd: Add provider model discovery and incremental imports for LLM, embedding, and rerank models. Preserve edited configuration across synchronization, expose model sources and editable limits, and apply the synchronized catalog to model selection and execution access.

## 3.21.1

### Patch Changes

- e42fc94: Make tenant and organization Agent Plugin installations directly available in the ChatKit Plugins menu. Remove workspace publishing and addition from Cloud and Desktop, prepare selected runtime resources on demand, and retain existing conversation versions, expert mappings and Connector configuration.

  Tenant packages inherit into organizations without sharing Connector credentials. Existing databases created with the original Agent Plugin SQL schema should apply `20261012-agent-plugin-installation-scope.sql` to allow tenant-scoped records.

- 7de8eae: Update ChatKit packages to 0.14.2 to preserve pending project confirmation when restoring conversations, and synchronize the API, Web and Desktop deployment lockfiles.
- f304e7b: Expose the current user's ClawXpert initialization status and recover missing or inaccessible bindings through the existing membership bootstrap queue. Recheck active organization membership before delayed jobs run, retain initialization failures for retry, and keep default workspace skill setup independent of ClawXpert creation failures.

  Add an explicit Primary LLM verification endpoint with bounded output and a 20-second deadline, and include the configured model when reading an available Copilot.

- d9db433: Reuse the desktop model cascader across application, template and assistant settings with custom field labels. Preserve authorized provider logos from Xpert, connection, capability and context metadata for model search and comparison without exposing credentials or changing installation selections.

  Keep the portaled model list scrollable inside desktop dialogs while preserving focus and background scroll locking.

- f816d25: Update the ChatKit packages consumed by Xpert to 0.14.1 and synchronize the API, Web and Desktop deployment lockfiles.

## 3.21.0

### Minor Changes

- 4fff330: Upgrade the shared ChatKit packages to 0.13.0 across Cloud, Desktop and server-side chat contracts, keeping workspace and deployment dependency locks aligned.

  Support shared group conversations with human and digital expert participants through the existing ChatKit chat, composer, header and workbench. Include participant-aware messages, member management and links to digital expert execution conversations, along with the new-tab workbench fallback and model names in context usage information.

### Patch Changes

- eecb9fa: Configure required builtin toolsets when enabling marketplace applications. Discover and deduplicate template dependencies across Assistant suites, select authorized source configurations, and provision independently managed copies before installing Assistants. Preserve toolset IDs during repair, roll back newly created copies on failure, and include them in installation health checks.

  Prepare a scoped configuration Workspace before opening toolset authorization. Persist new toolset bindings directly in that Workspace, support resuming or explicitly discarding unactivated configuration, and retain saved authorization after activation failures. Reject invalid Workspace identifiers before database access.

- f76a9c9: Let organization administrators import the official Agent plugins from one Git snapshot with a single button. Reuse existing package versions, isolate package failures, and display import results without granting workspace access. Expose the shared import command for system setup.
- eecb9fa: Support explicit coordinator and nested role dependencies in application Assistant suites. Validate delegation graphs, publish dependencies before callers, and include nested links in installation health checks. Repair entry-only installations in place, restore published drafts when needed, and retain scoped partial resources and all existing knowledgebase IDs for idempotent retries.
- c5e19d5: Make plugin runtime convergence account for registered API replicas without a fixed registration window. Retain failed rollout outcomes, guard late replica catch-up, allow authorized retirement of offline instances, and synchronize organization plugin removals. Hide manual restart prompts from non-SuperAdmin users while retaining background progress.
- 4b7a346: Add plugin installation as the final system setup step, with a paginated marketplace catalog, plugin details, filters, grouping, and selection across pages using Zard UI. Install selected plugins sequentially, skip failures, optionally import the official Agent plugins, and defer runtime activation until the batch finishes. Persist installation progress, resume interrupted work, and enter the organization only after runtime convergence completes.

## 3.20.0

### Minor Changes

- d18aa7f: Allow up to 128 exact relative file paths in explicit Agent output deliveries, for
  both individual files and archives. Keep relative-path validation and wildcard
  rejection unchanged.

  Extract the existing 10 MiB Assistant workspace upload limit into a shared server
  constant so runtime adapters can reuse it without depending on the HTTP controller.
  This does not change upload size or workspace access checks.

- a01cd48: Add the realtime voice model capability, model protocol adapter contract, and Bosi voice sessions. Assistant creation and settings can select an independently authorized realtime model and voice. The host relays bounded PCM audio over an authenticated, single-use-ticket WebSocket and dispatches durable Assistant tasks independently of call lifetime. Create the voice tables and timing columns through the platform's existing TypeORM entity synchronization (the schema-sync job in externally managed deployments), and configure allowed renderer origins before enabling calls. No separate realtime voice SQL migration is required.

  Introduce host-owned message envelopes with explicit source, target, correlation, and presentation for voice and future Assistant/Agent messages. Persist them in a dedicated typed `ChatMessage.messageEnvelope` JSONB column. Retain runtime execution, retry and branch history while applying consistent public-history filtering and protecting provenance from client edits. Apply the message-envelope migration before deployment.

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

- 00b626e: Separate Project Task creation from execution and add authorized Runtime discovery, explicit idempotent task dispatch, specification snapshots and task details. Persist attempts and pinned dispatch intents before launching through the existing Invocation runtime; serialize Project execution admission and preserve native handoff behavior.

  Support the built-in Project general agent as an explicit caller/reply identity. Computer invocations from this caller require a binding with an explicit `modelSource` referring to an accessible Assistant in the Project workspace; that Assistant supplies model policy, not caller identity or task ownership.

  Apply `20261006-project-task-runtime.sql` before deploying the host. This stage supports durable dispatch identity and explicit retry/inspection, but does not enable autonomous recovery scanning, reliable result messages, automatic continuation or acceptance workflows.

  Replace the legacy ProjectToolset and its creation command with the built-in `project-tasks` Middleware Plugin. Project general agents load it from the registry; Assistants can configure it through ordinary Plugin nodes and tool preferences. Preserve the six tool names while validating host-owned project/caller scope, localizing tool display metadata, and retaining Invocation status ownership.

- 3142346: Support explicit file/archive delivery in project task delegation, pin selections in durable dispatch intents and reject changed selections on replay. Share the delivery schema through contracts while preserving SDK exports. Reject wildcard paths before delegation and retain evidence-only review confinement.
- 98a7367: Add the versioned thread activity snapshot contract. Persist background Runtime
  continuation streams and expose authorized conversation discovery. Emit task and
  delegation resource cards into their owning messages and project current states
  without querying the Coding CLI from each viewer.
- a131790: Add optional message anchors and originating-view preservation to Workbench conversation navigation contracts. The navigation resolver accepts an exact thread and message, validates thread ownership and visible user/assistant message membership, and retains the default thread behavior for older requests. Validate optional anchors at the HTTP boundary before resolving access.

### Patch Changes

- b86bba1: Add resumable personal Bosi onboarding with tenant, organization and user isolation, private workspace preparation, workspace service connections, capability-aware model selection and recoverable template installation. Reuse existing Assistant bindings and persist initialization and welcome progress.

  Add authorized public Assistant name and avatar updates, a Desktop appearance studio with configurable characters, uploaded images and pets, and ChatKit appearance and computer controls. Preserve published configuration when saving profile fields and keep Assistant capability changes behind explicit settings saves.

- bf33018: Make managed background Coding CLI permissions configurable through the existing
  tenant model execution policy, defaulting to allow with per-tool restricted
  overrides. Pin the selected mode in runner receipts and keep evidence-only review
  restrictions. Advertise supported modes in CLI profiles; leave interactive and
  managed shell sessions unchanged.
- aa33949: Show bundled Coding CLI brand logos in execution headers, project task/attempt views and resource cards. Prefer published color variants, retaining monochrome when unavailable. Project graphs expose authorized executor identity, keeping the latest implementation separate from review attempts and preserving registered business icons. Unknown tools retain generic icons; status, execution and collection mechanisms remain unchanged.

  Keep brand assets, licenses and the React component together in shadcn-ui/brand-icons. Provide a React-free data entry for server resource cards; Coding runtime identity mapping stays in its domain adapter.

- d4dba33: Add the Conversation Map data and action services with authorized Assistant-family pagination, visible message search, branch-aware summaries, and typed branch titles. Reuse existing conversation creation, rename, branch, and navigation services, and return the existing side chat on request retries even after its source starts another run.
- 01fd502: Add the on-demand Conversation Map Workbench View with shared shadcn controls, React Flow layouts, searchable conversation and branch navigation, and host-backed display preferences. Include compact directory rows, content-sized cards, accessible action tooltips, and reproducible source builds.

  Use `agent.workbench` as the canonical Assistant Workbench slot. Normalize legacy `agent.workbench.fixed` and `agent.workbench.main` requests and plugin declarations at the host boundary, preserving authorization and opening preferences without duplicate views.

- deff039: Add persisted conversation Resource Cards, the public emitResourceCard helper and optional transactional Project creation receipts. Cards use typed Workbench navigation without changing file Artifacts. Scheduler creation now emits a receipt and offers an on-demand, authorized detail/edit/history View. ChatKit and Xpert SDK companion releases are required for the UI; publish public contracts/SDK before consuming plugins.

  Opening an Assistant Project target with a View now opens a separately scoped host tab, retaining the current conversation, composer and ChatKit mount. The target Project is authorized independently, and its View scope survives refresh and browser history. Explicit Project selection without a View retains its existing workspace-switch behavior.

- b66bdcc: Add optional invocation activity capture and an independent Coding Execution View. Persist scoped, resumable public CLI activity and private bounded output archives; unify direct runtime cards and project execution navigation without coupling collection to task acceptance.
- b86bba1: Add execution-scoped model grants, protocol bridges, CLI launchers, budget enforcement, attributed usage settlement and audited reconciliation. Expose the native model SDK and scoped host runner capability, and accept CLI prompt-cache hints without forwarding provider credentials to execution environments.

  Add typed Agent execution results, authorized file delivery and bounded task observation. Preserve background execution during logout, centralize conversation file access, retain explicit Assistant middleware configuration, and allow validated text-only receipts from image-capable tools. Include the API and Web releases required by these shared contracts and runtime changes.

- c0dd14c: Add provider-registered business task types with localized labels and controlled Lucide icon tokens. Persist taskType in the existing type column, preserve legacy values, and resolve presentation independently of hierarchy, status and assignee. Project Tasks list, tree, Gantt, board and detail views share one icon renderer. No database migration is required.
- 3185f56: Add explicit, revision-bound Project Task acceptance and rework decisions. Bind decisions to the current implementation, specification, and result or Artifact versions; keep retries idempotent and reject completion through generic task updates. Once independent review is requested, acceptance requires the latest valid passing review for that implementation.

  Expose runtime progress, delivery and consumption, review reports, decision history, and authorized human controls in Tasks & Timeline. OS provides the shared review protocol and validation; the current review dispatch gate requires the Computer OpenCode executor supplied by Pro. This batch does not include Computer execution, live conversation streams, or message cards.

  Apply `20261006-project-task-decisions.sql` after the task association and reliable reply migrations. Validation covers local tests and isolated PostgreSQL; it does not represent live model or CLI acceptance.

- d81dbe2: Allow Workbench Views to opt into conversation context updates while staying mounted, and connect exact branch and message navigation to ChatKit.

## 3.19.0

### Minor Changes

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

### Patch Changes

- 8a78318: Add explicit application Project types, provider-backed domain bindings, and typed Project provisioning/access contracts. App plugins using ProjectTypeProvider require these releases (3.19.0 or newer) and the matching host Project type endpoints/schema migration.
- 1e44173: Upgrade ChatKit UI to 0.5.13 and align ChatKit types on 0.5.9 across the host packages. Include the released history loading, reasoning, composer file selector, and plugin-provided approval presentation improvements.
- c953822: Support the assistant.execution Workbench navigation target and forward embedded ChatKit commands through the current view's authorized host handlers when local navigation is unavailable. Pass exact execution focus and a fresh request ID into the authorized conversation so repeated selections reopen the same record. Preserve the existing agent.workbench.fixed slot and conversation navigation compatibility.
- b7983c8: Add persisted knowledgebase keyword analyzer bindings and analyzer-lock state.
- 08f66e7: Allow private App workspace declarations and omitted sharing in appConfig. The matching host now creates private workspaces for application initialization and missing-workspace repair, including legacy declarations with organization sharing. Existing workspace visibility and membership remain unchanged on initialization retries and repair. Published Assistant runtime access continues to use its existing user-group and workspace-member grants.
- b62543f: Add editable prompt workflow scenarios, organization tags, expert associations, and expert-scoped capability selections. Refresh prompt management and command availability, preserve explicit field clearing, and send expanded editable prompts without expanding them again on the server.

  Requires the ChatKit types and UI release that introduces prompt scenarios and editable prompt drafts; update the host's ChatKit dependencies to that published release before shipping.

- 5f26e05: Add an opt-in frequent-question start screen using the existing question API, and expose the generic `platform.data-source.create` client command so plugins can open the host's permission-checked data source creation dialog without receiving credentials.

  The compact question list requires the ChatKit release supporting startScreen.promptsLayout.

## 3.18.6

### Patch Changes

- 9a2a2a0: Transcribe scanned pages through the existing image-understanding model, retain page order, skip embedded placeholder pixels, invalidate older image results, and display localized image-recognition notices.
- 089e3ff: Accept upload formats advertised by registered parsers, process plugin-converted spreadsheets as document text, preserve shared processing settings, and translate bounded parser errors including unsupported CSV encoding.
- 983b730: Prepare the Xpert 3.18.6 patch release, including plugin-sdk.

  Extend decorated MCP capabilities and structured knowledge graph runtime contracts.
  Improve document parsing and scanned-page understanding, semantic FAQ exclusion,
  manual tags during document import, and per-knowledgebase vector storage selection.
  Include schema-driven sliders and the scoped database workbench adapter.

  The target platform version is 3.18.6. Verify contracts, plugin-sdk, and xpert-ui
  all resolve to this version in the release version PR, including changelogs,
  internal dependency references, and lockfile entries. Publish the separately
  versioned Runtime Suite source images before creating platform-version aliases.

## 3.18.5

### Patch Changes

- 6a51c17: Add a shared knowledge document language hint and bounded, model-free language detection for natural text chunk boundaries. Preserve Auto strategy routing, explicit separators, token limits, and parent-child behavior, and expose the requested and detected languages in chunk previews.
- 95ec638: Add asynchronous knowledgebase automatic tagging with bounded document samples, numbered existing-label classification, strict server validation, model fallback, and idempotent incremental associations. Reuse organization/tenant Tag definitions with knowledgebase-scoped selection and preserve manual labels across concurrent classification and retries. Count explicit knowledge associations in the existing directory and protect referenced tags. Run standalone schema-sync before enabling the new code.
- 8402f72: Prepare the Xpert 3.18.5 patch release, including plugin-sdk.

  Add knowledge document chunk token limits, question generation, automatic and
  structure-aware chunking, spreadsheet table metadata, and format-specific scoped
  parsers with diagnostics. Preserve OCR chunk limits and table context.

  Extend MCP resource reads with scoped workspace files and the requested resource
  URI, preserve confirmation sessions, and reauthorize queued execution. Add PPTX
  preview and editing with binary workspace saves and edited downloads.

  The target platform version is 3.18.5. Verify contracts, plugin-sdk, and xpert-ui
  all resolve to this version in the release version PR, including changelogs,
  internal dependency references, and lockfile entries.

## 3.18.4

### Patch Changes

- 3f72082: Add opt-in lazy template catalogs, summary pagination, explicit prompt locales and source revision tracking. Existing eager template providers remain compatible.

  Restore role skill bindings when switching templates and preserve localized skill names during installation and selection.

- 7b97fee: Restore knowledge pipeline source selection and previews, refresh documents immediately after saving, and track background processing failures. Persist imported documents and task bindings atomically, and prevent stale failure callbacks from overwriting a newer document execution.
- 4be390b: Release Xpert 3.18.4 with aligned contracts, plugin-sdk, and Web application versions.

- 4e8c7ed: Reuse ContextCompressionReason from @xpert-ai/chatkit-types while preserving TContextCompressionComponentReason as a compatible public type alias.

## 3.18.2

### Patch Changes

- d107704: Add Assistant Profile display contracts and capability/activity indicators, trusted Assistant version identities, and the feature-gated Profile tab slot. Expose static Middleware Tool names and human Project access to plugin server services, and provide the shared Zard Hover Card interaction primitive.

## 3.18.1

### Patch Changes

- e260743: plugin mcp

## 3.18.0

### Minor Changes

- 8e63a8b: Release Xpert 3.18.0.

### Patch Changes

- dad112d: Add authoritative Project View runtime scopes, membership and scheduling contracts, read/edit/manage action access, immutable Xpert workspace data scopes, scoped Connector bindings with personal or shared authorization, eligible expert providers, Project-scoped workspace files, and collaboration support.
- 1c71b75: Add Project-scoped Connector authorization and scheduled tasks that run as a confirmed Project member.
- d45a0c8: Add governed Project instructions and skills with sandbox read-only enforcement.

## 3.17.6

### Patch Changes

- afb69b7: Release Xpert 3.17.6 after publishing the complete Sandbox Runtime image suite.

## 3.17.5

### Patch Changes

- 9e59e41: Add stable tenant- and organization-scoped MCP publication, capability, authentication, execution context, tool result, resource, prompt, app, task, and change-event contracts for the Xpert MCP publishing platform.

  Keep plugin schema contracts on the Zod v3 compatibility API while allowing consumers to install Zod 3.25 or Zod 4.

## 3.17.4

### Patch Changes

- 7b6954a: project

## 3.17.3

### Patch Changes

- 754866e: Add reusable enterprise H5 identity and single-assistant session contracts.

## 3.17.2

### Patch Changes

- fa1306a: Add conditional LLM pricing rules, provider-reported price authority, cache and add-on components, mixed cache-write TTL pricing, recurring daily price windows frozen at invocation start, and component-aware multi-unit usage reporting for specialized models.

## 3.17.1

### Patch Changes

- 612baea: Resolve model parameter defaults consistently across configuration UIs and runtime model creation, and expose provider parameter rules through the plugin SDK.

## 3.17.0

### Minor Changes

- 747732e: v3.17

### Patch Changes

- e44e5bc: Add shared IMAGE and VIDEO model clients, Managed Queue checkpoints for asynchronous AIGC jobs, host-owned model provider resolution, authoritative model usage reporting, and versioned token/generation/second usage accounting for model plugins.

## 3.16.0

### Minor Changes

- b800da5: v3.16

## 3.15.18

### Patch Changes

- 2f6bf18: Support localized plugin display names and descriptions across plugin metadata, the platform registry, and marketplace dialogs.

## 3.15.17

### Patch Changes

- 0a90701: release 3.15.17

## 3.15.16

### Patch Changes

- 90a268b: Initialize assistant template prompt workflows as reusable workspace commands.

## 3.15.15

### Patch Changes

- 8a0eba3: Calculate membership points proportionally, constrain tokens-per-point settings to safe presets, expose non-duplicated point usage by runtime organization in Copilot usage summaries, and support tiered model pricing.
- 5d4a308: Support multiple provider help links in integration configuration while preserving the legacy single-link fallback.

## 3.15.14

### Patch Changes

- 8a46f00: Expose shared marketplace categories and recommended template metadata through the Xpert marketplace contracts.

## 3.15.13

### Patch Changes

- 25664c9: Persist and aggregate conversation task summaries and enable the responsive summary card with resource opening in ClawXpert.

## 3.15.12

### Patch Changes

- b8bac1f: Add system-plugin Sandbox Actions, the action-oriented Sandbox Jobs Core, provider-neutral Runtime Definitions, the minimal Runtime Provider/workspace mapper SPI, Worker heartbeat health, and Browser execution-pool capability discovery.
- b905a58: Publish the Workbench file-open command key, file payload, and evidence payload contracts for host and plugin reuse.

## 3.15.11

### Patch Changes

- aa16ee9: Publish a browser-safe collaboration client entry at `@xpert-ai/plugin-sdk/collaboration-client`.

## 3.15.10

### Patch Changes

- c9d8401: collaboration & artifacts

## 3.15.9

### Patch Changes

- 601438f: fix org membership plan

## 3.15.8

### Patch Changes

- 7ab7aa1: Add connector contracts, management UI, runtime APIs, and connector middleware support.
- 121ced0: Final stable version

## 3.15.7

### Patch Changes

- 3249145: plugin artifact namespace

## 3.15.6

### Patch Changes

- 0473ce2: upgrade kb

## 3.15.5

### Patch Changes

- 693806f: workspace files

## 3.15.4

### Patch Changes

- bdcb73b: handoff messages

## 3.15.3

### Patch Changes

- 481ffba: file understanding & vector store

## 3.15.2

### Patch Changes

- 8fded17: plugin scope for tenant

## 3.15.1

### Patch Changes

- c1e4da2: managed queue

## 3.15.0

### Minor Changes

- 6f679b8: fix plugin tenant scope & human chat files types

## 3.14.0

### Minor Changes

- 54cff15: tenants and managed connections
- 6978bfd: release plugin tenant scope

## 3.13.0

### Minor Changes

- e6528c8: mcp apps

### Patch Changes

- f23228b: client commands for extension view

## 3.12.1

### Patch Changes

- 6a17eca: plugin sdk and mcp toolset close

## 3.12.0

### Minor Changes

- d017897: plugin integration guard

## 3.11.0

### Minor Changes

- d92d0f2: upgrade zard ui

## 3.10.1

### Patch Changes

- 49101da: release

## 3.10.0

### Minor Changes

- df9d7e2: agentic app

## 3.9.9

### Patch Changes

- 2acc11a: fqa of xpert agent

## 3.9.8

### Patch Changes

- 2558760: updates

## 3.9.5

### Patch Changes

- 9e37ff9: updates

## 3.9.4

### Patch Changes

- 07057a6: pet of chatkit

## 3.9.3

### Patch Changes

- ea234e5: skills & middleware selection
- 4920c48: Add runtime-selectable sub-agent connection metadata.

## 3.9.2

### Patch Changes

- 8187f99: Update chatkit

## 3.9.1

### Patch Changes

- e040933: Tenant shared workspace to organization's users

## 3.9.0

### Patch Changes

- 4dcf5b5: add sso in plugin sdk
- 7fff870: beta 2
- c76facd: beta v
- 5b5c8ef: Updates

## 3.9.0-beta.2

### Patch Changes

- Updates

## 3.9.0-beta.1

### Patch Changes

- beta v
