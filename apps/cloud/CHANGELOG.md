# @xpert-ai/xpert-ui

## 3.45.0

### Minor Changes

- 241b4bd: Move Assistant settings evolution to the React Workbench View provided by
  `AssistantSettingsViewProvider`. Keep the legacy Angular XpertSettings entry
  points available with deprecation guidance while adding the shared settings
  schema and Workbench View support for prompt, URL and view starters.

### Patch Changes

- c97ad66: Keep Project Library content providers on the project.content slot, enforce project.files access before mounting the Files View, and preserve project-scoped View host isolation.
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
- c58c23a: Add a lightweight ChatKit View discovery endpoint that returns only view keys and view definitions while preserving the complete manifest endpoint for callers that need it.

## 3.44.3

### Patch Changes

- 396bb3c: Open Sharing & access from assistant menus in Cloud and Desktop. Review inherited access and save member and group grants independently of draft publication using the same editor as organization apps. Workspace managers can share experts with active members without joining the organization directory. Explicitly suspended memberships remain blocked, and permission denials are shown separately from loading failures.

  Manage web app access, DingTalk, previews, QR codes, embeds, the API and scoped keys from the same assistant settings view. Duplicate assistants and export or replace saved drafts with revision checks, independently of publication.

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
- 473ef56: Update Cloud to ChatKit UI 0.32.1. Workbench keeps open views mounted when
  the window crosses the 960px breakpoint, preserving embedded sessions such
  as cloud desktops without reloading them.
- d776f81: Show featured applications and filterable official and community listings in Explore. Load lightweight application cards and let authorized organization administrators confirm plugin installation before configuring an application.
- cb41a09: Refresh the Explore experts page with rotating recommendations, a responsive directory and combined scene and capability filters. Keep access and approval status visible and preserve existing results while loading more experts.
- d776f81: Move Explore categories into the shared sidebar panel. Keep existing bookmarks, search terms, and marketplace visibility when switching between sections.
- 364b1fa: Separate recent notifications and announcements into paginated tabs, highlight unread items, and move delivery preferences into the notification dialog header.
- 3b4689e: Redesign organization application setup with a searchable directory, status filters and a responsive configuration panel. Use the active theme’s primary color for selection and setup actions. Show initialization steps alongside the form when space permits, preserve your place on smaller screens and distinguish a failed catalog request from an empty directory.
- 0f73737: Show application details immediately while saving the current selection in the background during organization setup. Rapid switches save only the latest pending selection. If saving fails, keep the current form open and offer a retry before setup can finish.
- 22505da: Support fixed, read-only project snapshots and conditional replacement of Artifact shares. Project managers control publication and revocation while visitors can only view the released PNG.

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

- c81696b: Update Cloud to ChatKit UI 0.31.3 and A2UI React 0.18.3. Users can follow
  sub-agent runs in Workbench and return to the original message. This update
  also fixes Traditional Chinese labels and shows a loading indicator on the
  widget button that submitted an action.
- 2d92230: Expose the shared `ConnectorActionsApi` (`platform.connector.actions`) capability with `listActions`, `invoke`, and `forAssistant` so application plugins can invoke authorized shared connector actions without receiving plaintext credentials. Add provider-agnostic action error classification, binding identity checks, application-level shared connector setup, and shared connector credential form helpers.
- c81696b: Rename the Chinese Workbench tab and its settings shortcuts to 专家设置 while preserving existing links.
- 5eef8a0: Unify the project task list and tree in Tasks, with hierarchy and flat grouping options. Remove the Files tab from Web and Bosi project navigation, keep existing Web file links working, and load project Library views and editors in Bosi.
- be1e300: Migrate built-in tool categories, middleware metadata, view entries, execution/task cards and file-processing tool icons to Hugeicons Free Stroke Rounded SVGs, including desktop-operation emoji and timer font fallbacks. Preserve the existing SVG contracts, inherit the host foreground and render knowledge toolbar action icons. Keep brand assets unchanged.
- be1e300: Complete Hugeicons Free Stroke Rounded migration across Cloud business pages, dynamic navigation, shared Formly controls, file-type glyphs, Desktop, shared React controls and built-in remote views. Preserve icon direction, loading/selection/copy feedback, inherited foreground and accessible labels. Keep brand/plugin assets, avatars, specialized diagrams and ChatKit-JS unchanged, with legacy caller-provided icon interfaces still supported.
- be1e300: Use Hugeicons Free Stroke Rounded for shared Angular control defaults, including loading, search, selection, sorting, pagination, date navigation and dialog actions. Complete sidebar dialog and workspace selector icons, and migrate Studio's agent/workflow panels, state inspector, feature configuration and assistant settings, including their shared model/variable pickers and prompt/code editor controls. Preserve caller-provided icons and templates, brand assets, canvas geometry and ChatKit-JS.

  Keep menu icon colors scoped to direct controls so nested colored workflow tiles retain their contrasting foreground in normal and active states.

- be1e300: Complete Hugeicons Free Stroke Rounded migration for dynamic feature, file, slash-command and skill icons, feature defaults and built-in automation templates. Preserve custom template icons and normalize existing built-in template names on load. Keep toolset icon assets, including Email and Planning, unchanged.
- be1e300: Migrate empty-state icons across account and model settings, data sources, analytics, notifications, knowledge graphs, chat controls and extension views to Hugeicons Free Stroke Rounded. Use explicit Hugeicons names through z-empty and verify transitions between populated, loading and empty states.
- 63bc706: Use Hugeicons for knowledge document HTML files and crawled web sources, remove legacy font-icon classes from migrated UI controls, and add template/provider regression coverage while preserving brand and compatibility icons.
- 2aafe78: Adopt Hugeicons Free Stroke Rounded for Cloud navigation, including personal settings, the user menu, and Studio's inner sidebar and assistant switcher. Migrate Studio toolbars and their nested menus, node actions, variable/environment/command panels, version publishing, and checklists. Add a compatible SVG renderer to z-icon with explicit per-icon imports, preserve business and brand assets and specialized diagrams, and keep ChatKit unchanged.

## 3.43.0

### Minor Changes

- 7a256e3: Extract the ChatKit file browser into a platform-owned Workbench View shared by Project and Agent hosts. Replace duplicate project file panels with the iframe entry and retain domain authorization, bounded file transfer, managed project content, and extensible volume bindings. ChatKit source remains unchanged.

  Unify Web project navigation around the shared Files view and four overview metrics: tasks, project experts, project conversations, and automations. Preserve existing asset records and legacy asset links through a redirect.

### Patch Changes

- 3556a2f: Expose optional owner-authorized analytics definition sharing through the existing authoring capability. Validate exact references and atomically update a bounded batch of organization visibility grants with revision checks, preserving immutable versions and upstream permissions.
- c3163fb: Update the bundled ChatKit UI to 0.30.3 to restore saved conversation skills after runtime IDs change and preserve Workbench dialog results when users save after the command deadline.
- 2ea5bd0: Update the bundled ChatKit UI to 0.30.4 so streaming `write_todos` snapshots are read from canonical `taskSummary.todos` contributions (includes `0.30.3`, `xpert-ai/chatkit-js#341`, and `xpert-ai/chatkit-js#342`).
- 33d8f2c: Define explicit service and process startup modes for sandbox managed-service adapters. Keep service readiness as the default, and separate observable process termination from private file attachments. Process mode excludes port and log readiness conditions and requires a compatible host and Runner implementation.
- b6a7e1e: Add optional passive admission inspection for invocations without a startup receipt. Authorize the original target and resolve the pinned provider; inspect only when no handle or reported outcome exists and the startup lease is absent or expired. The inspection context exposes identity and capability availability without launch or checkpoint authority.

  Accept only invocation-bound provider evidence of failed or cancelled admission, including the original attempt target for version 2 completion. Save against the exact inspected revision so a concurrent checkpoint or lease renewal invalidates stale proof. Providers without proof retain the existing unresolved behavior; no task replay, storage schema or HTTP API is added.

- e82a6fa: Return persisted Project Pipeline error and end events to the initiating Assistant conversation, independently notify the initiating account, and expose authorized read/present tools for committed output references. Background delivery shares existing thread admission, preserves user stops and credential audiences, and reconciles durable execution identities without replaying uncertain turns.

  Centralize cumulative user-notification protocol profiles and client preference order in a shared contract. Use versioned names across the server, Web and Desktop; preserve existing wire profiles and notification behavior while adding v4 pipeline events. Replace feature-named Accept exports with USER_NOTIFICATION_ACCEPT_V1 through USER_NOTIFICATION_ACCEPT_V4 and the current USER_NOTIFICATION_ACCEPT default.

- fd30d53: Add trusted installed-plugin background operations using existing sandbox managed services. Revalidate user and installation ownership, preserve original process receipts, atomically claim each launch before checkpointing, and reconnect for observation and cancellation without replay. Private files remain an independent optional provider capability.

  Allow managed-service conversation references to be null for independent operations; preserve ordinary conversation behavior and reject absent conversation parameters before ORM access. The existing ordinary-table synchronization relaxes the constraint without changing ownership or conversation cascades.

  Isolate plugin-operation workspaces, apply user storage budgets, and block anonymous access to the new subtree, including symlink targets. Account storage, login protocols and Coding business logic remain in plugins.

- e4673a3: Add an optional assistantId filter to ProjectAccessApi.listReadable. Apply existing actor access and Assistant binding policies in bulk while preserving unfiltered and archived-project behavior.

  Reduce Workbench loading time with deduplicated Assistant requests, smaller published Assistant queries and batched project authorization.

- 3b5785c: Add sandbox deployment declarations, invocation-scoped process and file contracts, optional process-private attachments, scoped trusted-plugin operations and passive sandbox reconnection. Capability identity remains stable across SDK copies; older adapters without these optional capabilities remain unsupported rather than falling back to host execution.

  These declarations require separately deployed host and sandbox implementations. They do not activate execution, change storage schemas or provide Coding-specific account behavior.

## 3.42.0

### Patch Changes

- 782db84: Expose scoped execution activity timestamps and a separate inactivity assessment without rewriting execution status. Record tool admission and captured reply-event times in existing receipts and display snapshot JSON. Assess 15 minutes without activity events as no recent activity; new replies/events update the display and preserve one continuous execution span. Share semantic state colors and keep unavailable timestamps explicit.
- 782db84: Assess execution activity at sampling time independently of the timeline cutoff, preserving completed intervals and recovery after new activity. Batch scoped receipt and ancestry aggregation to avoid repeated scans, and open unlinked records by execution ID without broadening their query scope.
- 67da3df: Release the API and Web application with extensible notification channels, application approval settings, localized configuration forms and channel decision delivery. Deploy compatible channel plugins and apply the notification configuration migrations before restoring external delivery.

## 3.41.0

### Patch Changes

- 9388ccc: Update the bundled ChatKit UI and shared primitives to 0.30.1 for collapsible messages and file lists, smoother disclosure transitions, compact tool image previews, accurate human-handoff tool status, and theme-aware tooltips.
- 8d370ee: Update the bundled ChatKit UI and shared primitives to 0.30.2 to persist scoped remote View presentation preferences and preserve floating component foreground colors across theme changes.
- 91d7767: Load ClawXpert recommendations by configured plugin template ID and show cards while their workspace toolsets are checked.
- 199a679: Add typed CLI authorization interactions and login lifecycle references. Codex profiles declare the structured account login protocol for their supported versions. Interaction data contains only bounded user prompts and excludes credentials and raw process output.
- 8732e94: Use one standard SemVer matcher for Runtime and CLI profile compatibility, preserving exact installation and policy pins. Accept minimum-only and wildcard ranges, reject malformed declarations, and retain explicit prerelease admission. Codex declares >=0.159.2 for Runtime execution, native authentication, background transport and chat bridging without an implicit upper bound.
- 9671c8f: Respect provider-declared separate approval and publication in Evolution review forms and change details. Approval records the decision without publishing; authorized users publish or retry afterward without approving again. Preserve existing combined version-write actions and staged-release packaging.

  Expose the typed UI policy and localized guidance, with neutral fallback text when the provider supplies no guidance. Keep provider presentation failures from triggering automatic publication, and retain server-side authorization and release checks.

- 16f203e: Add immutable skill-package foundations: extract allowlisted runtime files from exact Git commits, verify file and package digests, and store snapshots under the current tenant and organization. Extend the existing skill-source provider contract with optional version-control operations, reusing its scoped registry and plugin lifecycle for skill evolution. Compose the GitHub transport into the existing GitHub source provider and add a Gitea source with self-hosted HTTP(S) configuration, discovery, installation, immutable reads, idempotent candidate/PR creation and merge verification; sources without the extension retain their discovery and installation behavior. Check capabilities before candidate writes, preserve ancestry and executable modes, and verify reviewed heads and merge provenance. Normalize legacy GitHub candidate receipts into repository-scoped change request references. Governance registration, publication and Project adoption are integrated in subsequent changes.
- a980047: Add an EmbeddingMigration notice and save confirmation to knowledgebase model settings when the model name changes. Provider-only changes persist the selected connection and reuse the existing index, with a dimension compatibility check. Keep saved migration targets out of unrelated settings updates and preserve the existing rebuild status and retry flow.
- 2d4cf18: Allow managed applications to select an existing model connection explicitly and configure an Agent vision fallback independently of knowledge-resource parsing. Apply these bindings during installation and explicit platform model adoption, preserve configured instance fallbacks during template refresh, and route explicit image requirements to a capable configured fallback before retrying the primary model.
- 6f0d06b: Expose localized middleware tool titles in authoring previews and render them in Assistant settings and Studio. Preserve callable tool names and fall back to them when a display title is unavailable. Cover all skill engineering and feedback tool titles in both Chinese and English.
- a6558af: Expose typed pipeline participants and business outcomes through the existing subject resolver. Keep historical responsibility facts distinct from current account metadata and hide configuration choices from read-only viewers.

  Add a shared command for HTTP and Workbench responsibility updates, scoped to the authorized Project and current round. Domain adapters retain responsibility for eligibility, revisions, idempotency and audit records; configuring a participant does not execute work or grant approval.

- 27cae56: Let middleware providers customize Assistant template portability through provider registration metadata in the existing strategy registry, keeping the runtime middleware interface independent of template policies. Providers validate reusable options, omit instance bindings and restore compatible local bindings during upgrades; registered middleware with empty options can be shared without a policy declaration, while non-empty options require explicit migration rules.

  Preserve required nodes and tool switches for skill engineering, skill feedback and sandbox files. Move connector binding and skill dependency rules to their owning providers. Keep legacy publications readable without installed plugins while checking provider availability and imported options before installation and upgrade.

- 9996232: Use a compact two-row Project workspace header: project identity and actions on the first row, navigation on the second. Move the full title, owner, mode, update date, progress, and description into an accessible Project details popover. Adapt controls to the available workspace width, support localized labels and theme tokens, and preserve existing Project expert and navigation behavior.
- 21f17b1: Add scoped conversation trees and delegated execution history to Project views. Resolve exact execution navigation through current access checks, retain directory and pipeline presentation state, and keep delegated outcomes distinct from business acceptance.
- e6b8fc9: Show creator attribution and paginated Project conversations in the Assistant project directory, with scoped access checks and navigation that retains directory filters and expansion.
- 8611e80: Show Project experts in a draggable floating chat window on desktop and mobile, and remove the duplicate configuration sidebar so the workspace uses the full available width.

  Fix floating panel close-button focus handling and dismiss the panel when opening Project configuration, while preserving the conversation for reopening.

- 423c5d7: Expose the host View key and debug context to remote components. Reinitialize retained Workbench frames after a scope change so they resume requests against the new context. Preserve the existing complete initial-query validation and once-per-context initialization semantics, so language and theme updates do not overwrite user-edited queries; retain stale-response rejection, pinned-request invalidation and connection cleanup.
- d60bde8: Deliver typed nonterminal runtime diagnostics to the original caller with separate durable claims, preserve group continuation ownership, and authorize control of one existing Project task execution.
- 4d266aa: Define shared skill source, immutable version binding, feedback, evaluation and delivery contracts, and expose separate engineering and Workbench-management runtime capability interfaces for the skill engineering plugin. Keep publication, Project adoption and verified outcomes distinct; validate candidate paths, feedback references and explicit delivery retries at the input boundary.
- 07956d9: Submit skill candidates and feedback links atomically before dispatching Evolution evaluation. Execute immutable skill packages through the sandbox job contract under the independent evaluator's current identity, keeping expected answers private. Separate review and publication authority and publish only approved GitHub or Gitea packages whose merged bytes match the evaluated candidate, with idempotent receipts and explicit Project adoption.
- 59f270e: Allow an assigned independent reviewer with current engineering Project access to freeze private skill evaluation criteria through the default authenticated API. Serialize freezes with candidate edits, preserve immutable suites and idempotent receipts, and return the resulting revision without exposing inputs or expected answers in skill metadata or Agent workareas.
- 4fb8f50: Allow tools to declare localized action titles derived from participant-visible input. Retain the title across events for the same execution and tool call, including events with image attachments. Preserve existing title fallbacks when no valid action title is available; optional display callbacks do not grant access to private tool data or interrupt execution.
- b2e3503: Default account storage quotas to observation mode (`XPERT_STORAGE_QUOTA_MODE=observe`); retain explicit `enforce` mode, authorization, run concurrency admission, and temporary-space limits.

  On compatible NsJail runners, execute generated file helpers without a whole-workspace quota snapshot in observe mode. Coordinate mutations with the host file API through a filesystem lease, publish file contents atomically, and retain the original jail identity for uploads. Read-only helpers do not take the mutation lease. Arbitrary shell commands retain the bounded transaction and coordinate with file helpers; older runners retain their existing path. Mutating helpers enforce a 32 MiB per-file safety ceiling independently of account storage, and failed creates no longer fall back to replacing uploads.

  Roll out the API/SDK and NsJail runner together to enable the independent file channel. This does not remove the legacy shell transaction's limits or make unsynchronized external filesystem writers transactional.

## 3.40.0

### Patch Changes

- 9046284: Explain when an account can access an organization but has not joined it as a member. Preserve group authorization, show a clear sidebar notice with a refresh action, and pause automatic group-list retries until the user checks again.
- eaa6101: Upgrade ChatKit to 0.30.0 across Cloud, Bosi Desktop, server contracts and the
  draft plugin. Include semantic tool timelines and image previews, side-chat
  lifecycle menus and numbered titles, improved Workbench tabs and launcher,
  and stable hosted-session renewal. Keep workspace and all deployment locks
  aligned with the published packages.
- e39193c: Attach validated skill usage metadata to the existing read tool completion and hide legacy metadata-only skill cards without losing provenance. Preserve existing Computer/Dashboard categories and Widget, MCP, search, retriever and Canvas behavior.
- 7036731: Allow tool-owned public presentation policies to opt into validated immutable image attachments. Publish these references on normal tool lifecycle events without exposing private artifact payloads or image bytes.

  Keep cached presentation declarations scoped to the execution, call ID and tool name so reused call IDs cannot inherit another execution's image opt-in.

- e4ac458: Allow platform-managed project pipelines to omit the run timeout or specify any positive safe integer in minutes, including approval periods longer than 30 days. Bindings with an explicit timeout retain their original deadline.

  Make the maximum number of business rounds optional. An omitted ceiling allows additional rounds and subsequent runs on the same instance. Explicit ceilings still apply cumulatively.

- 2e24728: Assign human pipeline gates to organization accounts, user groups, or project roles in Web and Bosi application settings. The platform resolves eligible accounts for personal notifications and verifies current membership before accepting a decision. Existing applications can retain their saved user assignments.
- 32a0ca0: Show pending human approvals first in the project pipeline node dialog. Approvers can review evidence and select an outcome before submitting their decision.

  Display evidence properties and arrays as nested lists, with formatted Markdown for summary and markdown fields in the approval and evidence views.

  Document the optional `summary` and `markdown` evidence fields on the plugin SDK's evidence resolver.

- 48df540: Add tool-owned activity and target declarations, bounded participant-visible tool events, and authorized immutable detail snapshots. Skill, Sandbox Files and Shell tools provide descriptive activity metadata without changing model results, skill usage records or existing Computer result components.

  Coordinate publication with the ChatKit shared protocol, Xpert SDK tool-detail API and ChatKit UI release.

- 05e4a0b: Support archiving and restoring side chats through authorized thread metadata updates. Delete a side chat and its message-edit branches atomically while preserving main and sibling conversation history, rejecting active threads and independent child branches. Add localized validation errors and HTTP, lineage, and PostgreSQL regression coverage.
- ea023ea: Preserve registered tool titles, icons and activity declarations on failure events, including validation errors before a tool start event. Prefer the failing tool's public error declaration over inherited parent metadata, and keep display metadata scoped to the matching tool.

## 3.39.0

### Patch Changes

- 8529cf0: Include the shared Assistant capability toolset contracts in the Web application release so capability setup can use workspace connection availability and dependency errors consistently.
- 8b46342: Allow installed file editor plugins to open and save standalone Assistant files
  using the published Assistant's authorization and volume scope. Preserve file
  revision checks and keep download references bound to the authorized volume.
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
- b867788: Use ChatKit UI 0.27.2 for clearer upload errors, reliable conversation retries and run controls, and longer Workbench downloads.
- a98f2e2: Support organization-owned application setup, published role bindings, and in-place completion of existing installations.
- fdc02dc: Release the shared runtime fixes for complete sandbox file reads, read-only workspace concurrency, and bounded verified image comparisons.

## 3.38.0

### Patch Changes

- a6266ef: Allow trusted artifact document hosts to opt an iframe into file downloads when mounting it.
- 9b5c471: Upgrade the ChatKit dependency family to UI 0.27.0 and types 0.24.0, with Angular 0.18.6, web component 0.19.6 and web shared 0.18.6. Align development, API, Web and Desktop locks so Widgets use the released shared primitives and inherit ChatKit theme and density consistently.
- 2a774c5: Add the turn-scoped `ConversationRuntimeCapability` with `publishWidget()`. Allow plugins to publish and restore A2UI Widgets and register one scoped Widget action provider per Widget type with an explicit set of handlers from their own Nest modules. The host resolves durable references for live messages and history, dispatches authorized actions through a shared ChatKit endpoint and removes providers and handlers when their installation is unloaded. Plugin-owned strategy decorators can declare a registration category and name for ownership and conflict checks before module initialization.

  Expose `NamedProviderRegistry` as an opt-in shared registry for validated, owner-qualified providers with strict conflicts. Consolidate discovery, scoped name lookup and subscription cleanup in `BaseStrategyRegistry` while preserving ordinary registry naming and replacement behavior.

## 3.37.2

### Patch Changes

- ddeee0f: Update ChatKit shared types to 0.23.1 and UI to 0.26.1, keeping workspace,
  API, Web and Desktop dependency locks aligned with the latest stable releases.
- 7426cdf: Rotate bounded thread-maintenance scans independently and isolate per-thread failures. Persist actual tool exit times and reconcile interrupted tool projections from matching execution receipts while retaining outputs and historical timing uncertainty.
- 14635d6: Align controlled Handoff producers and workers with admitted queue contracts. Persist fenced callback receipts and safe publication diagnostics, preserve uncertain outcomes without replay, and provide scoped evidence-based recovery for historical callbacks.

## 3.37.1

### Patch Changes

- b9a475b: Preserve the first Assistant submission while a newly created conversation is synchronized with the route, preventing an empty conversation when Project navigation is delayed.

## 3.37.0

### Patch Changes

- f417c34: Upgrade ChatKit UI to 0.26.0 and shared types to 0.23.0, with compatible Angular,
  Web Component and Web Shared packages. Bring compact file resource cards,
  document plugin navigation and published child-assistant tool details to Cloud
  and Bosi, keeping workspace and deployment dependency resolutions aligned.
- deccfeb: Open Project DOCX and PDF files through the shared plugin file editor, alongside PPTX, so Cloud uses the registered document rendering, persistence, and access controls.
- 50dd6cf: Let tools declare which inputs, outputs and errors conversation participants can see. Application users can see the registered tool name, icon and declared details without assistant configuration permissions. Live updates and conversation history use the same tool message, while the model receives the full tool result.
- 793e1f4: Carry declared Artifact icons and rendering families through catalog metadata so resource lists can display explicit type icons. Keep the shared icon schema composable while preserving required output fields in published declarations.
- c4ee3aa: Add explicit catalog refresh, indexed cursor reads and suppression-only path coverage for Spaces. Preserve live source authorization while bounding candidate reads and remove repeated Project checks within one page request. Validate persisted path metadata before using it to suppress duplicate files.

## 3.36.0

### Minor Changes

- Add shared contracts and SDK support for operation-based collaboration, version-bound selections, authorized content transfer, provider-owned files, and isolated browser draft bindings. Keep domain persistence in the resource provider while reusing platform authorization and transport.

  Preserve source-issued certification and exact values in analysis evidence, add bounded query reuse with current permission and source checks, and support explicitly accepted group result delegation. Restrict project member responses to public identity fields.

  Adopt the published ChatKit and Workbench packages, integrate local draft storage in Cloud views, and expose approved tool calls to live MCP App views through the existing client-tool execution path.

  Allow native ARM64 browser-video builds with a digest-pinned multi-platform Playwright base while retaining the existing AMD64 child image. Document collaborative artifacts, Sheets, trusted data, deployment and recovery in English and Chinese.

- ab3a8ed: Show the sample count and paired baseline and candidate accuracy for provider-declared groups in the latest target replay. Customer intent routing includes independent order-tracking cases where the customer explicitly declines a refund.
- 16a4f69: Open the measured cases behind a target's candidate accuracy and inspect individual outcomes in the original replay.
- 4a9bad9: Consume the updated task result contracts and distinguish execution results, optional file delivery and explicit acceptance decisions.
- 4a288f9: Expose the Workbench iframe bridge at `@xpert-ai/plugin-sdk/remote-component` so independently built plugin views can request data and run actions in the active scope. Host appearance is passed to the view for rendering.

  Project owners and managers can review customer intent routing across conversations in Workbench, inspect the original turn, and retrieve the receipt for each decision.

### Patch Changes

- c051e4f: Add scoped Event Inbox sources, durable receipts, partitioned recovery, and binding controls.
- 6889e73: Pin confirmed invocation completion independently of result delivery recovery. Reduce repeated coding delivery context, clarify node execution statistics, and guide feedback-linked rework and evidence-based final reporting.

  Historical invocation snapshots without a confirmed completion timestamp leave runtime timing unavailable instead of deriving it from later metadata updates.

## 3.35.0

### Minor Changes

- eb44fd1: Share Project configuration between Cloud and Assistant Workbench through a portable view with scoped member, skill, connector and automation editors. Keep project access, configuration revisions and task run-as consent in the owning services, and launch OAuth using short-lived single-use browser tickets.

  Expose configuration operations through a View-independent ProjectConfigurationApi with trusted actor/project scope and concrete business methods. Keep View action parsing inside the independently registered configuration plugin module.

### Patch Changes

- 6b9b857: Add a host-owned Project Pipeline node for approved plugin archive installation. Capture exact human-gate input evidence, reauthorize the publisher on recovery, and keep bounded MCP test access separate from deployment.
- 5bfc27b: Allow signed-in Project managers to raise an existing Pipeline native-model token ceiling through an audited, revision-checked and idempotent management API. Preserve historical usage, unknown reservations, call limits and decisions, and apply the effective ceiling to admission and status reads. This budget covers host-native LLM requests with persisted Pipeline ancestry; it does not cover Computer CLI usage or unrelated coordinator continuations.
- c238eb6: Update the coordinated ChatKit packages for shared resource navigation, provider icons, editable prompt drafts, and Remote View OAuth popups. Align the workspace, API, Web and Desktop dependency locks with the published release.
- 2ae6a77: Add the canonical Coding Project plugin with its own configuration schema, delivery pipeline, Assistant template and skills. Use native host installation after exact-candidate human approval, with plugin-owned delivery evidence and independent acceptance.
- 7c65f33: Add the optional Scheduler Assistant capability. Users and agents can schedule a recurring difference check in the current branch, a selected accessible conversation, or a new chat on each run. The monitor retains its interval and difference history across runs.
- 1e59570: Separate ordinary execution duration from the tenant ceiling while preserving explicit legacy policies. Pin grants to a bounded requested duration, keep lease periods within that duration, and expose the remaining authorization lifetime for trusted launchers.
- 28e846a: Add an on-demand, user-owned Xpert development environment for Linux hosts, virtual machines and containers, with locked runtimes, supervised services, private initialization and authenticated local CLI handoff. Reuse verified builds while retaining API migration checks, and serve the completed development UI using the development-light configuration without a resident compiler. Document cloud Computer orchestration separately from the local tooling.
- 90b9f29: Observe background LangGraph checkpoint rejections immediately while preserving the original failure for graph execution to report. Carry the pinned patch and matching locks through API, Web and Desktop dependency preparation.

  Backport only the rejection-observation fix from [langgraphjs#2969](https://github.com/langchain-ai/langgraphjs/pull/2969) to LangGraph 0.4.7. Track the deferred official-version migration and patch removal criteria in `patches/README.md`.

- 608ce5f: Track host-verified archive provenance separately from client source configuration. Serialize duplicate/replacement decisions under the plugin store lease, reuse matching immutable installations without reloading, and repair missing package directories from the same approved archive. Keep configuration edits separate and return installation targets without claiming runtime convergence.
- 4e56d50: Expose the existing validated Project task snapshot in Runtime context without reply routing, new permissions or environment-specific task dispatch. Runtime adapters can combine task purpose with the host runner receipt to provide workspace instructions. Clarify coordinator and Coding Runtime responsibilities in the cloud-coding skill to avoid nested CLI execution and untracked Shell fallback during delegated delivery.
- 8a639bb: Define execution review, pinned review subjects, structured findings and rework references for Project tasks. Reuse ProjectTasksApi for scoped, read-only acceptance receipts; keep the passing execution-review requirement in the Coding Project plugin. Validate safe relative candidate and evidence paths without imposing Computer snapshot directory exclusions on generic task reports.
- 674b534: Add schema-defined, non-secret Project type configuration with scoped access, revision-checked updates, and a managed database migration. Expose the effective task duration within tenant execution limits and preserve configuration defaults separately from saved overrides.
- db88c62: Renew invocation startup leases for up to ten minutes while the launch owner remains active. Pin each startup owner, preserve revision checks, and stop renewal after cancellation, ownership changes, expiry or persistence failure. Clear the startup fence when launch completes. Renew short leases before expiry while preserving the default heartbeat frequency.
- b0ef7bf: Preserve required plugin deployment request and receipt fields in published TypeScript declarations so the Coding Project plugin compiles in the API image.
- f5b727d: Define explicit, versioned task-result file references and an optional operation on the existing execution runner. Reuse relative-path validation and the existing result envelope; hosts verify bounded file bytes and SHA-256 without changing task acceptance or artifact-export authorization.
- bd53631: Add a host-only command for verified plugin archive installation and inspection, and enforce restart authorization inside the serialized installation decision.

## 3.34.0

### Patch Changes

- d06faed: Store existing Artifact content through the system FileStorage provider while preserving storage-agnostic logical references, protected local content, Artifact authorization and fixed versions. Read tenant storage settings from the SDK request context. Changing system storage configuration requires operator-managed data migration without changing file references.

  The internal Artifact byte storage implementation is beta and may change incompatibly. No new Workspace file API or public reference fields are introduced.

- 31fa495: Add atomic acceptance and group-scoped placement of published Artifact grants, with authenticated source-management and conversation-scoped list, read, query and removal endpoints. Reuse the Artifact library viewer while keeping group references out of ordinary Project catalogs and retaining legacy source authorization.

  Read integrity-checked fixed version bytes and revalidate grants, group membership, reference state and provider registration before releasing presentation results. Keep authoring Project identity separate from the group's runtime Project. Interactive queries require an explicit type allowlist and use the current viewer's data permissions; drafts, export and source file browsing are not exposed.

- 31fa495: Add the OS foundation for explicit cross-project use of a fixed published Artifact version by one group in the same organization. Source managers issue expiring read grants, group owners accept or remove them, and source managers can revoke them. Recheck group membership, the bound runtime Project, source status and resource policy on each authorized read; persist lifecycle and access audits.

  Artifact types must opt in to authenticated group use and can enforce resource-specific delegation policy. Grants do not confer source Project membership, data query permissions, draft access, editing, export, copying or onward sharing. Viewer/reference APIs and application integration follow in separate batches.

- 7fa90aa: Bridge source Artifact grant management from embedded authoring Views through the authenticated Cloud and Bosi hosts. Validate the current Assistant, canonical source Project, declared View commands/actions and account continuity before forwarding requests. Keep login credentials inside the host and return only domain responses; group hosts do not expose source-management authority.
- 172929f: Add an opt-in Assistant capability that attaches the user-input middleware to the primary Agent. Capability changes use the existing graph composition and removal flow without adding a feature flag.
- 3c37f0f: Support native Windows PowerShell commands in Bosi with platform discovery, Windows working directories, per-command approval, and Job Object supervision for cancellation and descendant completion.
- 8d2caf2: Provide a host-owned conversation resource directory for current Project content and accepted references in the exact group audience. Add semantic type, origin and cursor filters to Resource Assistant discovery, and support authorized Project content navigation in group conversations. Revalidate runtime membership, project binding and reference grants without copying shared resources into Project catalogs.

  Reuse the canonical resource locator in group links and live navigation events. Normalize historical flat reference/content IDs when reading persisted messages, while new messages use only `resource.kind` and `resource.id`.

- fc9bd43: Export Desktop's voice control and unread Assistant summary types from the public contracts entry point. Use package imports throughout Desktop instead of reaching into contracts source files, including notification parsers and Assistant ordering.
- 31fa495: Add explicit group analysis consent, exact published binding delegation, scoped resource query tools, execution audits and post-query/publication authorization checks. Keep existing read grants view-only and preserve upstream viewer data permissions.

  Resolve analytics from the existing Artifact Type registration and execute through Analytics Runtime independently of presentation providers. Share fixed-version content checks between viewing and analysis, retain domain parameter constraints, and keep group execution APIs internal to the host.

- 23d499f: Show authorized public group messages, participant filters and causal reply relationships in Conversation Map. Keep private Assistant execution records separately authorized and add a current-group message navigation target.

  Unify direct and group conversation map projections, typed relationships, paging and capability-driven shared views.

- f36d183: Use a dedicated direct creation path for group Projects while retaining application-managed provisioning. Recover interrupted content initialization without overwriting owner edits or Project classification, and reject entity-managed types, unavailable types and conflicting existing Projects from direct creation.

  Name the shared implementation `ensureProject` in `project-provisioning.ts`. Clarify that an `updated` result includes initialization recovery for an existing Project and does not necessarily indicate metadata changes.

- 1c02f14: Automatically project allowlisted Widget, resource card and MCP App result snapshots into group transcripts. Publish from the runtime producer, reconcile on completion, preserve card-only results and deduplicate updates independently of final reply completion. Retain group analysis delivery checks and exclude private App sessions, raw tool steps and reasoning.
- 591a751: Limit group Composer Project type choices to the Assistant's configured type. Derive group Project creation and binding validation from the primary Assistant, reject mismatched types, and retain general Project compatibility for Assistants and legacy Projects without an explicit type.
- 0e41849: Keep group Projects independent by default and require explicit consent to reuse a Project used by another group. Filter discovery by usage, primary Assistant type and Project management rights before pagination; serialize cross-group binding attempts and require Composer selections to use the group binding flow.
- d3523eb: Reject group sends that target Assistants requiring an unbound Project before persisting messages or delivery receipts. Return a typed `GROUP_PROJECT_REQUIRED` error with the affected participant IDs, while preserving accepted-message retries and allowing the original request after Project binding.
- e31bdce: Distinguish partial and final group replies with an explicit replyStage. Only a committed final tool reply completes the sender's answer and suppresses the last automatic answer for the same request. Preserve progress, collaboration, retries and legacy final-reply semantics.
- 7e9e3db: Support a separate browser-reachable signing endpoint for private S3-compatible buckets, preserve object content types through unified uploads and quota wrappers, validate signed URL expiry, encode public object keys, and invalidate tenant settings caches after changing the default provider. Document the POSIX Workspace/Artifact boundary and add real MinIO regression coverage.
- 58f86f3: Include the shared resource type icon contracts and Plugin SDK metadata. The API preserves provider-declared icons in authorized group resource links for card rendering.
- d500d54: Define fixed-version group resource grants, references, bounded analysis policies and Workbench navigation contracts. Add opt-in artifact type validation, optional Artifact Type analytics bindings and query-provider sharing checks and a typed grant-management capability for external authoring plugins.

  Keep source and runtime Project identities separate, and defer the legacy short-ID generator until first use so importing shared contracts remains compatible with embedded View CSP. Runtime authorization, query execution and client workflows follow in separate changes.

- 8ba2e83: Expose an installation-bound asynchronous PluginContext.readConfig() method that reads current configuration from the database on demand, without background polling. Preserve scope and runtime artifact boundaries and fail explicitly on unavailable or invalid configuration. The synchronous config snapshot remains compatible with existing plugins.
- 04954f6: Scope decorated Tool component keys to their owning plugin. Reject conflicting root-module provider declarations before Nest construction and report the failed plugin without blocking healthy platform traffic. Keep deployment convergence strict and preserve artifact identity, lease and recovery fences.
- 219faae: Upgrade ChatKit UI to 0.22.0 and shared types to 0.20.3 for governed shared resources and Workbench navigation. Align the workspace, API, Web and Desktop dependency locks with the published releases.
- 54f469b: Move ordinary user-input and Plan Mode behavior into the configured middleware. Register a fixed tool schema and use existing runtime state for prompts and response validation, without extending the plugin SDK context or injecting question-specific middleware during subgraph construction. Plan Mode requires the user-input capability, and configuration and publication reject unsupported Agent connections.

## 3.33.1

### Patch Changes

- 6dad054: Open the selected Assistant's chat directly in standard deployments. Visiting the App Workbench in standard mode now returns to chat.
- d7bbbb0: Remember workspace pet visibility in the browser for each signed-in user and organization. Closing the pet turns off the personal switch and removes the workspace launcher. Members can turn it back on in their profile when the workspace assistant is available.

## 3.33.0

### Patch Changes

- 7e89657: Add bounded Artifact Document query scheduling, separate queue and execution deadlines, request reuse and supersession, source execution status callbacks, and grouped query delivery. Preserve per-document authorization, replay checks and live dispatch protection.

  Include the shared SDK runtime update in API and Web application releases.

## 3.32.0

### Minor Changes

- e7b2da6: Add user-group and direct-user business-area grants with consumer, publisher and domain administrator roles. Explain effective grant sources, apply live membership revocation, and authorize published Assistant consumption independently from workspace authoring.

### Patch Changes

- a35bd1f: Carry validated public provider diagnostics through Analytics discovery, queries and Agent tool messages with execution correlation. Preserve unknown-error redaction and revalidate access before exposing provider causes.
- 56c6c5e: Clarify model connection disable counts with tenant-scoped reference details, distinct current resources, historical records and explicitly unresolved JSON/snapshot matches. Identify blocking default settings, preserve configurations and the existing disable prerequisite, and provide matching English and Chinese explanations.

## 3.31.0

### Patch Changes

- 6561b42: Expose optional source-declared column metadata in AnalyticsProviderResult for schema-aware authoring without changing strict binding validation or runtime APIs.
- 3f43604: Reuse each published Assistant's technical account for background execution. Keep Assistant identity and resource checks in server-ai while managed queues restore generic account identities. Preserve human configuration and approval permissions, existing View identity and audit mechanisms, and model access and billing boundaries.
- 8643de1: Enable System Integration and Agent Marketplace by default for newly initialized tenants in development and production. Honor explicit `FEATURE_INTEGRATION=false` and `FEATURE_XPERT_MARKETPLACE=false` overrides, while preserving existing tenant and organization feature selections.
- 7895e19: Keep saved embedding targets visible independently of active vector indices. Enforce model batch limits at the host boundary, expose rebuild errors and batch correction in the current knowledge settings dialog, and retry the saved target without replacing active vectors before success. Protect rebuild state from configuration readback and cover failure, refresh, retry and stale-task isolation with nonempty embedding inputs.
- 7302333: Restore plugin browsing and organization-scoped management for authorized authors. Validate organization access and uninstall targets while preserving system, tenant, marketplace administration and restart restrictions. Scope plugin convergence reads to the requesting organization and avoid displaying a zero installed count when loading fails.
- 9a9127b: Allow authenticated users to read scoped tag definitions while retaining tag management permissions. Recover tag selectors and workspace rendering after request failures, with retry feedback and cache invalidation on scope changes. Add HTTP isolation and frontend regression coverage for #1327.

## 3.30.2

### Patch Changes

- 7c7788b: Restore current scoped execution identities centrally for knowledge workers. Record embedding rebuild failures independently of revoked business permissions, guard state changes by task revision, and provide authorized recovery and retry while retaining active vectors.
- 8f70f91: Allow users to read parameter rules for models in their authorized catalog without provider-management permission. Use the scoped lookup for model switching, parameter editing and account model details while preserving provider credential and mutation permissions.
- 6296d57: Allow administrators to delete disabled model connections after clearing current business references. Recheck scope, permission and dependencies on deletion, purge connection credentials and custom models, preserve historical usage and identity, and prevent restoring deleted connections.
- 80b5f64: Update ChatKit UI to 0.21.2 and its Xpert SDK dependency to 0.20.2 for unified conversation menus and activity SSE recovery fixes. Refresh and verify the latest published ChatKit versions across workspace, API, Web and Desktop dependency locks.

## 3.30.1

### Patch Changes

- d7a5f46: Detect deployed web builds independently of login, offer a dismissible bottom-left update notice and an About update action, and revalidate entry resources while retiring legacy Angular service workers.

## 3.30.0

### Minor Changes

- 785f4db: Add a Growth tree view to Conversation Map for discussion forks, Agent delegation, and recorded tool activity, with tapered branches, a floating activity inspector, and centered canvas fitting. Unify map perspectives under one tab and add searchable project and conversation selectors with server-side pagination and cached scroll positions. Preserve authorization and historical snapshot boundaries, and provide English and Chinese feature guides.
- fa765b0: Manage model providers through named connections, typed model catalogs, compact configuration dialogs, and an inline plugin marketplace. Keep connection identity and model type visible in Assistant selection and membership configuration.

  Separate default model purposes from provider connections, add defaults for common media and retrieval model types, and migrate valid legacy defaults without changing credentials or existing Assistant bindings. Retain compatibility reads for unmigrated defaults.

  Add previewable, reversible bulk model replacement for editable Assistant drafts, and validate destination parameters when switching models so incompatible settings are not retained.

### Patch Changes

- d573a89: Allow Analytics Definition owners to publish or revoke organization visibility for immutable script and declared-file snapshots. Keep private source restrictions in discovery and revalidate the current viewer's upstream access on execution.

  Support provider-opted-in repair of legacy Artifact file bindings when sharing, validating source identity, every saved payload and existing link policy while preserving ownership and versions. Report unavailable authenticated presentation support separately from missing or inaccessible content.

- 1a7ca04: Share one notification SSE connection per authenticated scope across visible pages, relay invalidations between pages, and release connections and retries when a page becomes inactive. Refresh notifications after visibility or page restoration and retain polling when cross-page coordination is unavailable.

  Make development route preloading opt-in to reduce contention with API requests and component compilation while preserving production preloading and explicit opt-outs.

- ce1e7c3: Disable Pet in the Claw Xpert conversation shell using the existing `pet: false`
  option, hiding both Pet and the minimize-to-Pet action.
- 98c31e4: Export OpenAICompatibleEmbeddings for model plugins to reuse authoritative per-request usage callbacks. Preserve transport batching/retry behavior, capture provider usage before vectors discard it, and keep accounting callback failures outside the transport retry loop.
- f5eec71: Include authorized conversation metadata in thread reads and message counts in activity snapshots so ChatKit can reuse its history baseline. Reuse ChatKit's loaded context in the Cloud host instead of fetching messages again. Read task summaries without synchronous legacy backfill writes and cache unchanged message projections by caller and message revision while rechecking file relations.
- d7ce6da: Add explicit tenant integration grants for selected or all organizations, separated into configuration, invocation, and Assistant binding purposes. Enforce the same policy during discovery and runtime consumption without exposing credentials or widening management access.

  Provide tenant authorization controls, scope labels, and disabled unavailable selections in Cloud. Supply the persisted Assistant scope when publishing triggers, and expose usage-aware integration reads to plugins.

  Coordinate deployment with the WeCom plugin update for xpert-ai/xpert#1269. Apply the integration sharing schema through the normal schema-sync deployment gate; existing tenant integrations remain private until an administrator grants access.

- e193f4f: Default tenant-scoped integration creation to manual configuration and explain that QR authorization requires an organization. Provide an organization switcher before the QR flow and clarify ownership of the resulting integration.
- 9957882: Update ChatKit UI to 0.21.1 and shared types to 0.20.1, including the UI's Xpert SDK 0.20.1 dependency. Align workspace, API, Web and Desktop dependency locks for the latest chat header, compact composer, follow-up queue and conversation loading improvements.
- 84156d0: Update ChatKit Angular to 0.18.1, types to 0.20.0, UI to 0.21.0, web component to 0.19.1, and web shared to 0.18.2. Align workspace, API, web, and desktop dependency locks with these releases.

## 3.29.1

### Patch Changes

- ccc040b: Disable Assistant maxConcurrency customization and omit it from LangGraph execution. Retain the deprecated type field for plugin and external-template compatibility, accepting it without errors and silently ignoring it. Remove it from built-in templates and strip legacy values when saving drafts or publishing Assistants. Resolve approval tool calls by checkpoint identity across trailing tool results and repeated tool names, and distinguish unfinished work from approval stops.
- a870de9: Allow channel plugins to supply stable chat source identifiers through the shared TChatFrom and RunSource contracts without adding each provider to the platform's literal list. Accept nonempty producer identifiers in handoff routing configuration while preserving exact source, tenant, and organization matching. Keep legacy source values and persisted conversation attribution unchanged, and let the agent chat dispatch contract inherit the shared source type. Existing channel plugins require no payload migration; new plugins need the updated contracts when compiling. Source attribution remains separate from execution identity and authorization.
- 1b736d9: Do not expose unresolved saved model references as selectable provider models after rename or deletion. Preserve historical selections for explicit reselection, show an unavailable-model warning, and prevent saving an unavailable default model. Existing model-access revocation semantics are unchanged.
- 1f1c7b7: Explain unavailable plugin marketplace details without assuming that a package is nonexistent or private. Preserve structured lookup errors, localize access and availability guidance in English and Chinese, and offer retry for transient failures while keeping navigation back to the marketplace available.
- 5449238: Reset generation parameters when changing model identities while retaining client retries and same-model overrides. Preserve numeric input drafts and commit edits before saving. Persist explicitly cleared optional parameters without restoring defaults or sending them in provider requests, including ModelExecution snapshots and native protocols.

## 3.29.0

### Minor Changes

- 78cd9c0: Expose project Artifact references through Content Catalog and the Artifact Library capability. Add authenticated read-only viewing, pinned version selection, reusable sharing and explicit copy policy without creating shares during collection or viewing.

  Expose provider-owned localized Artifact type names in Spaces lists, cards and share management so shared conversations remain recognizable independently of the reference relationship.

- 78cd9c0: Add ArtifactTypeProvider contributions with loader-owned namespace, explicit installation binding, content validation, sharing restrictions, and snapshot or authenticated presentation modes. Persist typeBinding on Artifact and deny unbound or unavailable types without fallback. Reuse the existing Artifact runtime API and Presentation Provider protocol.

  Implement conversation snapshots as a built-in Artifact plugin, retaining the ChatKit read-only message UI and source authorization. Add an isolated anonymous snapshot viewer without a query channel; keep authenticated queries scoped to the current viewer and matching plugin installation. Remove the previous host-only source-policy contract. Existing experimental untyped records are not automatically converted.

- 78cd9c0: Add revocable, expiring conversation text snapshots with organization membership checks, opt-in public links, a full-width Cloud viewer using ChatKit's read-only message list, preview validation, and bearer-token log protection. Project and group conversations cannot be exported. The shared renderer receives only authorized text and theme data, without live conversation credentials.

  Add a personal shared-links settings dialog with search, pagination, owner-only snapshot previews, and confirmed single/bulk revocation. Management excludes delegated Assistant credentials and preserves conversations and shares created after the reviewed cutoff.

  Persist conversation exports through existing Artifact containers, immutable ArtifactVersions and revocable ArtifactLinks. Reopening and copying reuse the stored URL. Enforce conversation source availability and export restrictions on shared Artifact content entrypoints, including raw URLs. No separate ConversationShare entity or token-recovery migration is introduced.

  Keep conversation rules in conversation-sharing as a built-in Artifact type plugin with Artifact-owned share queries. The conversation feature module registers its type and host view directly, without a separate built-in plugin aggregation module. Register through the SDK type protocol, persist the installation binding, and reject unavailable types without fallback. The former host-only source-policy interface is removed.

  Use the existing CLIENT_BASE_URL for share and management URLs, exposed through the shared clientBaseUrl bootstrap setting. Conversation sharing requires no feature-specific deployment configuration. Public sharing is available by default but still requires explicit owner confirmation; the default audience remains organization-only with a seven-day expiry.

### Patch Changes

- 4b07221: Add the built-in administrator execution-observability plugin with an expandable Assistant/conversation timeline and five read-only analysis tools. Reuse scoped existing execution and usage records, preserve unknown lifecycle phases and costs, and ship shared shadcn/Tailwind remote assets without new tables.
- b459105: Preserve new messages sent after interrupted tool runs by checkpointing input identities and committing their consumption with model history. Keep new Send, checkpoint Resume/Retry, and tool/model loops distinct; preserve completed tool results and record unknown outcomes for missing results without rerunning old tools. Add graph-level regression coverage for interruption, repeated input text, recovery, middleware, and delegated input scope.
- 3b03ad7: Delegate scoped database workbench discovery and location handling to registered plugins. Preserve actor authorization, source revision checks and independent connection cleanup without a built-in engine allowlist.

  Breaking SDK change: remove the legacy SQL adapter, dialect validation and quoting exports. Database plugins now own these implementations; SQL consumers migrate to the plugin-repository sql-workbench helpers. Strategies explicitly declare workbench support and runners accept the requested DatabaseLocation. Upgrade the MySQL/Doris, PostgreSQL, HANA and DB Studio plugins together with this SDK; old plugins without the registration opt-in are unavailable to the scoped workbench until upgraded.

- 03e933f: Update ChatKit UI to 0.20.0 for conversation sharing and workbench clipboard support, with matching build and deployment dependency locks.

## 3.28.0

### Minor Changes

- f9b312a: Release the Project content catalog, compatible resource editor discovery, and durable resource lifecycle recovery in the API and Web applications. Deploy the matching contracts, plugin SDK, ChatKit, and resource plugins together, and apply the content operations schema migration before starting the maintenance worker.

### Patch Changes

- 59d850d: Consolidate daily navigation into Bosi and move assistant views, conversations, project/workspace navigation, and module sections into the shared sidebar panel. Preserve the Data & Ontology entry and the settings page layout. Keep pinned panels stable on hover and switch only on explicit selection, retain per-panel search and scroll, and clear scoped content when the user or organization changes. Preserve existing actions and permission checks, with accessible mobile, keyboard, and pointer navigation.

  Align menu typography, row spacing and icon sizes across primary entries and panel content. Keep an open panel aligned with the sidebar when it expands, collapses or resizes.

  Prevent the retained, hidden panel overlay from blocking sidebar clicks after repeated navigation and sidebar expansion.

  Retain the existing workspace, project and plugin tabs alongside panel navigation, synchronized through the current route. Show assistant profile cards from the panel header avatar instead of a separate menu item, and remove the sidebar footer divider.

  Unify navigation color hierarchy: secondary text and monochrome icons become primary on hover, keyboard focus or selection; titles and primary actions remain prominent, while section labels and metadata stay muted. Respect theme colors and reduced-motion preferences.

  Center collapsed rail icons, the logo and account avatar across the full sidebar width. Hide the compact rail's scrollbar without disabling scrolling so long assistant lists cannot shift the icons. Round assistant panel avatars and unify menu icon columns, row spacing and secondary action spacing.

  Show organization group conversations inline in the assistant directory, with collapse, shared search, creation and personal pin/archive controls. Add rounded avatars and name fallbacks to directory rows; discard group results and pending navigation when the account or organization changes.

  Align conversation row icons and labels with the shared panel's action rows using the same icon column and spacing.

  Make Assistant profile cards compact with content-driven height, a smaller header and avatar, tighter detail spacing, and larger corners. Show the full description once while retaining profile tabs and extension views.

  Match collapsed project and workspace button widths to the icon rail. Navigate primary-menu clicks to their default authorized page while keeping hover as a preview. Open Assistant Remote Views in the ChatKit Workbench maximized, with layout state retained through URL history and manual restore.

- 6d7a820: Keep routed Workbench layout notifications compatible with the published ChatKit types while retaining support for maximized and split layouts from newer ChatKit builds.
- 869040b: Remove the legacy ClawXpert workbench section and split-layout controls so the embedded ChatKit fills the conversation page. Preserve authorized navigation and resource preview fallbacks.
- f8fc2cb: Give the main content beside the platform sidebar rounded left corners and a subtle theme-aware shadow, consistently across expanded and collapsed sidebar states.
- acc951f: Add a shared hover panel beside the collapsed desktop sidebar. Keep the panel mounted and positioned while switching main menus, with delayed dismissal, keyboard access, and existing click navigation preserved. Add a header with the current menu title, an expandable and clearable search field, and a pin toggle that reserves page space while keeping the icon rail. Animate panel entrance and pin transitions, respecting reduced motion. Pinned panels fill the page height and share the page's outer rounded surface without the floating card shadow or gaps. Hovering other main menus preserves the pinned menu and search until the panel is unpinned. Allow pointer and keyboard width resizing only while pinned, remember the preferred width locally for both modes, and constrain it to the viewport. Panel content and search results will be connected separately.
- 4995ec0: Publish the shared Computer Codex isolation-policy contract, launch-conflict and environment-unavailable errors, and matching metric events. Update bundled cloud-coding guidance and Codex profile revision 7 to inherit the host policy and distinguish model availability from command readiness.

  The managed Computer launcher, command preflight and seccomp changes are implemented and released by Xpert Pro; this shared-package update alone does not add those runtime capabilities to an OSS installation.

- 9585d4e: Resolve custom native model capabilities and credentials from the authorized provider model record. Pass the selected model's reasoning effort to Codex, accept namespaces containing only client-executed Responses tools, preserve budget callbacks across separate LangChain module copies, and report sanitized native transport diagnostics.
- 1c7c7dc: Preserve validated, non-secret Assistant model parameters through delegated execution grants and model construction. Apply supported request overrides before provider defaults, normalize output-token aliases, and retain host-owned retry and authorization controls. Map native protocol settings explicitly and reject incompatible parameters instead of silently dropping them.
- 15e3ad0: Preserve durable MCP control delivery and checkpoint tool identity across replicas and input continuation. Keep task receipts separate from business output, complete official recovery migrations, and verify the full Assistant/Pipeline-to-Sandbox chain with independent processes and storage.

  Require actual AssistantTask settlement evidence before Pipeline cancellation completes, and register the control entities in the official schema catalog.

- f8f005b: Fix page-wide flicker and missing content when scrolling the Explore expert catalog by replacing repeated hover-action backdrop filters with theme-aware card backgrounds. Apply the same treatment to template actions while preserving opacity transitions and the header and featured preview glass effects.
- 7535029: Support automatic Agent runtime bindings across Computer, SDK, process and external service transports. Preserve existing execution protocols and interactive approvals while removing user profile/binding forms. Derive authorization from the current actor and Assistant, and resolve launch settings from installed strategies through a scoped capability, without a host runtime inventory. Old configuration is not migrated or reused.
- b21c640: Persist MCP execution ownership before sending work, redeliver original-generation control and retain settlement until handlers and attached work actually finish. Add a negotiated control receipt, unique task admission, non-replaying input continuation, and conversation pause/termination bridges. Include conservative migration for legacy tasks.
- 4820bf3: Add pinned runtime host/generation targets, descendant completion evidence, original-host control compensation, and a shared process supervisor. Legacy receipts remain unconfirmed; unsupported supervision cannot release controlled work.
- 8b07951: Add owner-only project deletion with confirmation to project configuration, refresh recent projects after deletion, and guide entity-managed projects to their application lifecycle.
- 4a22aea: Reconcile persisted plugin restart failures against the current server generation, retain operation identities across failures, and isolate browser state by authenticated scope. Fence restart publication atomically so stale tabs cannot replace newer desired plugin versions. Preserve exact runtime admission checks and server-owned setup activation.

  Separate browser persistence, schema validation, and restart reconciliation policy. Report invalid or unavailable storage explicitly, preserve in-memory state when persistence fails, and verify scoped records before removing legacy cache entries during migration.

- 22025b3: Fix downloads in the task results and coding execution views when the host returns
  authorized file bytes as a data URL. Download those bytes as an iframe-owned
  attachment, retain HTTP grant support and reject unsafe or malformed URLs.
- 8741bfe: Report old/new argument line counts and actual file additions/deletions after sandbox edits. Compute line differences in the existing sandbox process without Git or temporary files, with bounded comparison work for broad rewrites. Unchanged replacements succeed with a zero diff. Sequential batches retain per-edit feedback and partial progress; unavailable statistics never prevent editing.
- 47c4d17: Bind Sandbox jobs and host callbacks to durable execution generations. Redeliver original-target control, retain capacity until runtime and attached work actually settle, prevent implicit replay, and support explicit retries of settled generations. Add provider evidence and conservative legacy migration.
- 59d850d: Search each sidebar panel's own authorized business data, with independent queries, grouped results, pagination, loading/error states, and cancellation when the query, account, or organization changes. Cover Bosi automations and conversations, Assistant views and archived conversations, accessible projects/workspaces, plugins, configured model catalogs, MCP services/runtimes, evolution records, approvals and settings navigation. Open results at their matching business destination while preserving the existing Settings layout.

  Add validated, scoped conversation-title search before pagination; preserve owner, tenant, organization, Assistant, private-conversation and archive restrictions, and escape SQL wildcard characters.

  Apply literal, paginated search to evolution target names, learning summaries, candidate versions, evaluations and deployments; retain existing strategy, mechanism and organization restrictions.

- 7cb662b: Show the current membership and remaining allowance above the sidebar account menu, with a compact usage ring, hover summary and accessible details popover linking to personal billing. Keep cycle allowance separate from personal points, handle unlimited, inactive and missing plans, and clear scoped data when the account, organization or permission changes.
- a724133: Expose a versioned public thread control view backed by durable execution evidence. Keep accepted cancellation pending until owned work settles, gate recovery/input actions, and whitelist public run-control fields.
- 2004c43: Update ChatKit UI to 0.19.1 and web-shared to 0.18.1, including the UI's required Xpert SDK 0.18.0 dependency. Keep workspace, API, Web and Desktop dependency locks aligned.
- 89e7398: Update ChatKit UI to 0.19.2 and types to 0.19.1 with Xpert SDK 0.19.0, including stable run controls during reconnects, Workbench view layouts and content navigation, and notification dismissal fixes. Keep workspace, API, Web and Desktop dependency locks aligned.

## 3.27.0

### Patch Changes

- 52a3241: Let Assistant capability providers explicitly opt into parameter-free creation switches through supportsQuickCreation. Cloud discovers these options from the server instead of hardcoding Project management, so Spaces and future plugins can participate without bespoke UI. Preserve model authorization, existing capabilities and revision-checked composition; apply and save all selected capabilities before publication.
- 5330be4: Upgrade ChatKit packages and provision the independently versioned pet resource
  package during Cloud builds. Serve the bundled offline resources at the default
  /pets path without a resource URL environment setting or runtime CDN dependency.
- 147683a: Preserve reasoning and cache token details in priced LLM receipts so Model Gateway can validate and settle reasoning-model calls. Keep usage with unavailable or inconsistent pricing pending settlement instead of treating it as a successful zero-point charge. Add regression coverage from the SDK callback through gateway validation and idempotent membership ledger settlement.
- d6efa08: Keep API startup available when an external plugin pipeline contribution fails contract validation, including legacy templates that omit projectTypes. Isolate constructor and discovery validation failures, exclude invalid contributions from the catalog, and report scoped diagnostics without payload values. Preserve strict explicit registration, built-in validation, dependency injection and non-validation errors.
- 078e6fe: Allow trusted Artifact document hosts to opt into exact HTTPS origins for scripts, styles, fonts and images while preserving the offline default and blocking direct data requests, frames, workers and eval. Share resource checks between preview routing and the document CSP.

  Preserve safe analytics error codes, failure stages, retryability and localized repair guidance in both HTTP responses and Agent tool errors. Distinguish read-only SQL rejection, parameter binding failures and output contract mismatches without exposing private provider errors. Add browser isolation coverage and regression cases for parameterized Doris month filters.

- c3509ee: Expose `ProjectAssistantBinding` and return `assistantBindings` from managed Project provisioning so native pipeline applications can bind role executors by plugin, template and agent identity. These are resolved role requirements; `xpertIds` remains the Project membership list.
- de45823: Keep document source contracts browser-safe and include their transitive types in
  the isolated Cloud build. Register durable display snapshots and conversation
  revisions in the packaged SQL migration flow so clean databases initialize in
  dependency order and existing deployments receive the required fields.

## 3.26.2

### Patch Changes

- d80b159: Include Poppler and validate LibreOffice, fonts and two-page UTF-8 extraction before document preview execution. Add the isolated LibreOffice NsJail binding and retain dependency, conversion, extraction and timeout diagnostics. Publish a new Runtime Suite artifact and regenerate production digest bindings through the release workflow; existing production locks are not changed by this source fix.
- 8ac278b: Restore missing assistant settings translations across English, Simplified Chinese, and Traditional Chinese, and remove duplicate translation sections that hid existing labels.
- 389933d: Require pipeline templates to declare their supported application and project types. Filter the configuration catalog and enforce the persisted project type when saving configurations and starting runs, so templates cannot execute in unrelated projects.

  Upgrade pipeline contributions together with the host and create compatible configurations for typed projects; legacy definitions without an explicit project type are not implicitly accepted. Preserve runtime scope in the remote-view preview host for realistic plugin verification.

  This release intentionally remains on the 3.x patch line. Before upgrading, add
  explicit `projectTypes` declarations to existing pipeline contributions and saved
  templates. Older templates are rejected; no compatibility fallback is provided.

- 32d695d: Withdraw API replicas from readiness-aware ingress before draining, refresh plugin admission independently of rollout bookkeeping, and expose validation and lease diagnostics. Preserve structured runtime errors in Desktop with bounded recovery for safe requests and clear recovered session errors. Compose deployments must route all API ingress through the new readiness-aware gateway.

  Give admission monitoring an independent provider lifecycle, validate a configurable ingress propagation budget, and distinguish runtime completion from ingress acknowledgement.

  Keep authenticated readiness independent of tenant settings, bound Redis cache reads and writes with database fallback, and stop queuing cache calls while timed-out operations remain pending.

- f168ddf: Use the shared searchable model selector during template installation, constrained to the setup response's eligible model identities. Preserve valid selections and defaults across refreshes, reject invalid selections before submission, and disable interaction during installation. Hide parameter editing in this identity-only flow and support keyboard selection in the model menu.

## 3.26.1

### Patch Changes

- c553b26: Introduce one canonical Analytics source model and runtime for database connections, versioned Definitions and Artifacts. Add scoped configuration management and settings UI, and restrict DataSource Types to real database drivers. Remove versioned protocol adapters and migration inventory. Analytics plugins and saved documents must use the canonical source envelope; this release intentionally does not decode historical Bindings.

  Use the shared JSON Schema form and Zard controls for Analytics settings, including nested schema references, union choices and JSON values. Fix the settings navigation icon.

  Add scoped Agent definition authoring, provider inspection/preflight, and retry-safe immutable registration. Make Analytics settings a management-only surface.

  Resolve unnamed MCP servers consistently between automatic definition discovery and the MCP runtime, and reject ambiguous normalized server identities.

  Explain duplicate-grain validation failures to Agent tools without exposing upstream errors, enabling repair of search-result tables that contain multiple snippets per URL.

- f15330e: Refresh the coordinated ChatKit package locks to the latest compatible published patches. Align transitive-only ChatKit dependencies in Desktop with the selected versions while preserving the workspace's dependency and override policies.
- 2984151: Show the explicit Project tasks capability label in Studio middleware settings before falling back to linked view titles. Preserve runtime activation, navigation and access checks for task results and coding execution views.
- 968e11c: Fix the isolated Cloud production build by resolving JSON Schema references with an ES2020-compatible own-property check, preserving protection against inherited properties.
- d55c27c: Use an empty configuration only when middleware options are omitted across tool preview, testing, execution and View runtime resolution, including previously published Assistant nodes. Preserve explicit invalid values for provider validation and keep runtime node context consistent without rewriting saved graphs.
- a6f9323: Allow signed-in Assistant sessions to start Project pipelines with live Project, Assistant and Connector permission checks, without development-only environment or Project allowlists. Preserve durable delegation requirements for resource credentials and log safe diagnostics when pipeline observation is deferred.

  Resolve saved pipeline subjects to their authorized business Workbench view through an optional subject adapter entry, so opening the business workspace stays inside Bosi and selects the associated review.

  Make pipeline cards and headers more compact, add persistent zoom and fit-to-view controls, and combine zoom with the status bar. Separate sequential steps and logical nodes into dependency-ordered columns with dedicated control headers and dividers, and place lane execution indicators at the bottom right.

- 2bdca1e: Align the active Project tasks tab underline with the navigation bar's bottom border by removing the tab list inset and making tab buttons fill its height.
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
- 138821f: Allow Assistant templates to select an authorized language model without requiring a Primary configuration. Resolve existing bindings and eligible defaults from the governed model catalog, preserve model options, and revalidate access before installation.
- d3ad3a5: Refresh the Cloud assistant sidebar after successful template installation. Preserve installation history while reporting current target availability, disable opening deleted or inaccessible assistants in Cloud and Desktop, and clear stale opening errors when starting another installation. Keep interrupted-request recovery and idempotency intact.

## 3.25.0

### Minor Changes

- 3e0460d: Align the core platform packages on a shared release line. API, Cloud, Contracts, SDK and server foundations move together to the next minor version.

### Patch Changes

- babce0b: Return typed errors for disallowed or unavailable Assistant model selections. Preserve failed execution and thread error details while releasing the run claim after admission rejection.
- c2b52ba: Include Assistant runtime dependency compatibility in application releases. Ordinary plugin updates produce non-blocking recommendations while unavailable dependencies and explicit version requirements retain actionable runtime errors.
- ba77738: Allow compatible ChatKit patches within the current minor line and provide an explicit dependency refresh command that keeps workspace and deployment locks aligned. Docker builds continue to use frozen locks.
- 4ff6010: Use the resolved model context window consistently for primary calls and context compression. Preserve explicit provider limits and remove model-name guesses that can incorrectly reject summary input for custom endpoints.
- cfb0181: Prevent JSON Schema array add buttons from submitting their containing form, including MCP service configuration forms. Adding an item now leaves the form editable until the user saves it.
- 0f55121: Ship the shared legacy model capability conversion fix in application images. Preserve explicitly configured streaming tool calls and the authority of newer model features while keeping multi-tool-call support a separate explicit declaration.
- 8a0c256: Expose configuration tabs for existing MCP Publication plugin sources, rendered from each bound provider's `configSchema`. Preserve schema UI metadata, mask saved secrets and reject stale saves without changing ordinary toolset registration or installation.

  Allow native providers to validate connection values before persistence. Preserve array secrets by their source reference when entries are moved or removed, and reject ambiguous or mismatched references. Avoid eager tag joins when locking connection rows on PostgreSQL.

  Allow administrators to delete disabled MCP services after confirmation, clearing publication records and installation references while retaining source plugins and tools. Removing shared-service admission in an organization only removes that organization's access and records.

- 27fab44: Resume pending plugin rollouts when API capacity recovers, preserve last-replica outage approval and generation fencing, and keep the plugin settings page tracking waiting releases until completion.
- 854a4c0: Include the Project type business-task concurrency policy in application releases,
  allowing business applications to declare their task capacity through the Project
  type catalog.
- 1b5096f: Validate provider credentials before saving by reusing model discovery when supported, or by testing a user-selected model or endpoint. Expose an optional SDK validation policy and typed preview API, show discovered models and actionable authentication errors, and repeat validation on save without persisting the test target.
- 1cd5a33: Expose a governed REST client runtime for enabled read-only operations on existing OpenAPI connections. Reuse platform credentials and permissions, pin operation contracts, and bound JSON transport without redirects.

## 3.21.1

### Patch Changes

- 2e7af88: Include the shared MCP Client Runtime SDK capability in application releases. The API provides governed read-only tool discovery and calls using existing connections, current-viewer authorization and pinned schema contracts.

## 3.21.0

### Minor Changes

- c4f9bb3: Add organization member sharing and scoped user-group authorization for Assistants. Separate resource sharing from organization group management, enforce active organization membership and runtime-only grants, and keep access changes consistent across published versions.

  Use the existing Zard UI theme for the sharing page and hide group authorization when the account cannot view organization user groups.

### Patch Changes

- 02345e3: Upgrade all shared ChatKit packages to 0.16.0 and align workspace, API, Web, and Desktop dependency locks. Include floating Workbench chat, image reference thumbnails, and the latest message interaction and workspace preview improvements.
- c5299e6: Align tag-select fields, selected chips and suggestions with the shared theme and compact input density. Keep Assistant sharing buttons at a consistent page-local height with responsive alignment.
- 2e488be: Manage data retention exclusively from the default tenant and apply its cleanup switches and retention periods to all tenants. Ignore other tenants' previous retention overrides, preserve conversation references and pending settlements, and retain model usage facts when removing expired call records. Only default-tenant SuperAdmins can change these global policies; missing or disabled default policies do not trigger cleanup.

  Keep retention parameters out of the generic tenant settings editor and only display saved changes after the request succeeds. Failed saves preserve the original value and editable draft and show an error.

## 3.20.5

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

- ddeb74f: Upgrade the shared ChatKit catalog to 0.15.0 and align workspace and deployment locks. Deliver selected-plugin skill command shortcuts, descriptive subcommand labels, theme-aware code blocks, and concise external Assistant messages alongside the authorized command execution and template sub-agent Sandbox provider fixes.
- 94dd967: Run one-click official Agent plugin imports as background jobs so large catalogs no longer keep a single HTTP request open. Persist progress per tenant and organization, show incremental results, and resume the same Git snapshot after page reloads or API restarts without repeating completed imports. Duplicate requests reuse the running job, and partial package failures remain visible.
- 616bab6: Add an optional group identifier to the Workbench runtime scope and resolve group views through the authorized group context API. Keep views bound to the resolved Assistant and conversation, ignore stale responses when switching groups, and avoid falling back to personal views while group context is loading.
- 616bab6: Add the SandboxWorkspaceMount contract and optional workspaceMounts provider creation option for mounts resolved after application authorization. Include conversation scope in application-side Sandbox acquisition and cache identity without forwarding business authorization context to providers.
- 616bab6: Move Assistant template requirements from the installation dialog to a dedicated tab on the template detail page. Load requirements in the selected organization scope, support retry after loading failures, and link installation users to the detail page for dependency setup.

## 3.20.4

### Patch Changes

- 4e29238: Resolve Agent Plugin connector definitions from persisted tenant and organization configuration so catalogs, OAuth callbacks and runtime calls work across API replicas and restarts. Preserve historical connector identities and authentication methods when a native provider replaces generic MCP OAuth.

  Allow supported connectors to select or create a system integration in the connection dialog, remember its ID for reconnects, and resolve application credentials using the connection's persisted scope. Generate integration names automatically and deduplicate retries. GitHub requires the companion GitHub Connector plugin update to expose this flow and replace dynamic client registration.

- 3b7f2cd: Extend the existing api_key table and authentication flow with USER-bound personal keys in account settings, with one-time secret display, hashed storage, expiration and revocation. Use the same endpoints and authentication flow as existing API keys, restoring the personal key's human owner and current permissions. Preserve ordinary login-only management endpoints and the existing resource-key and ChatKit session flows; no personal-key-specific route opt-in is required.

  Instances that tested the separate-table draft can preserve those credentials with the one-time `packages/server/src/api-key/personal-api-key/migrate-personal-api-keys.sql` script after schema synchronization.

## 3.20.3

### Patch Changes

- f60db7b: Exclude expired and unready replica registrations from plugin rollouts, validate returning replicas before admitting traffic, and restart one candidate at a time. Preserve healthy peers on failure, add bounded plugin startup diagnostics and an event-loop-independent watchdog, and restore verified last-known-good plugin configurations without retrying failed recovery indefinitely.

  Protect the last healthy replica unless an authorized operator explicitly permits downtime. Pin replacement admission to the active generation's cumulative plugin manifest so queued updates cannot block the current rollout or inherit outage consent.

- 558b1cd: Add provider model discovery and incremental imports for LLM, embedding, and rerank models. Preserve edited configuration across synchronization, expose model sources and editable limits, and apply the synchronized catalog to model selection and execution access.

## 3.20.2

### Patch Changes

- e42fc94: Make tenant and organization Agent Plugin installations directly available in the ChatKit Plugins menu. Remove workspace publishing and addition from Cloud and Desktop, prepare selected runtime resources on demand, and retain existing conversation versions, expert mappings and Connector configuration.

  Tenant packages inherit into organizations without sharing Connector credentials. Existing databases created with the original Agent Plugin SQL schema should apply `20261012-agent-plugin-installation-scope.sql` to allow tenant-scoped records.

- 7de8eae: Update ChatKit packages to 0.14.2 to preserve pending project confirmation when restoring conversations, and synchronize the API, Web and Desktop deployment lockfiles.
- 02f3081: Release API and Web application images alongside the shared ClawXpert initialization recovery contracts and MCP App history / View runtime plugin SDK updates. Keep both application images aligned with the updated shared packages.
- f816d25: Update the ChatKit packages consumed by Xpert to 0.14.1 and synchronize the API, Web and Desktop deployment lockfiles.

## 3.20.1

### Patch Changes

- 75f1cd3: Support browser microphone recording with optional shared tab audio through declared View client commands and a host permission dialog. Produce independent 24 kHz PCM WAV chunks, preserve ordered retryable delivery in page memory, and carry the initiating View runtime scope to event and file actions. Add translated source selection and upload-lifetime guidance.

  Keep capture state and controls scoped to the initiating identity, View and Project, respect capture ID selection, and stop on device loss, scope changes or recording limits. Confirm meeting creation before starting capture, release devices on failed or cancelled startup, and preserve the final audio block before the stopped event. Add regression coverage for permission cleanup, delivery retries, scope changes, PCM processing and browser/native command separation.

- ae1fb5f: Add scoped knowledgebase discovery, readiness and action-permission APIs with authorization-aware cursor pagination. Preserve the legacy list behavior with deprecation guidance, and fail indexing when supplied generated-image semantics are invalid instead of indexing placeholder content.

  Clarify runtime and provisioning API responsibilities, and organize the SDK guides into English documentation with updated navigation, branding, package assets and cross-references.

- e55a7dc: Improve application marketplace cards in Web and Desktop with full-bleed previews, app logos and compact translucent glass overlays. Reveal descriptions and actions on hover or keyboard focus, keep them available on touch devices, and size cards to prevent internal vertical scrolling or clipped actions at narrow widths. Use fixed-size panels with transform animations and matching loading placeholders.

  Preserve validated image, SVG and emoji application icons in the Desktop catalog and setup details, provide preview and logo fallbacks, and show publisher and tag information in application details. Add catalog regression coverage for supported icons and rejected URLs.

- 9286a0f: Refine marketplace application cards with theme-aware translucent gradients, compact logos, and cover-aligned blur layers that stay aligned while details expand. Improve dark-theme text contrast and keep the web card glass independent of backdrop sampling.

## 3.20.0

### Minor Changes

- 4fff330: Upgrade the shared ChatKit packages to 0.13.0 across Cloud, Desktop and server-side chat contracts, keeping workspace and deployment dependency locks aligned.

  Support shared group conversations with human and digital expert participants through the existing ChatKit chat, composer, header and workbench. Include participant-aware messages, member management and links to digital expert execution conversations, along with the new-tab workbench fallback and model names in context usage information.

### Patch Changes

- eecb9fa: Configure required builtin toolsets when enabling marketplace applications. Discover and deduplicate template dependencies across Assistant suites, select authorized source configurations, and provision independently managed copies before installing Assistants. Preserve toolset IDs during repair, roll back newly created copies on failure, and include them in installation health checks.

  Prepare a scoped configuration Workspace before opening toolset authorization. Persist new toolset bindings directly in that Workspace, support resuming or explicitly discarding unactivated configuration, and retain saved authorization after activation failures. Reject invalid Workspace identifiers before database access.

- f76a9c9: Let organization administrators import the official Agent plugins from one Git snapshot with a single button. Reuse existing package versions, isolate package failures, and display import results without granting workspace access. Expose the shared import command for system setup.
- c9f9379: Group Knowledge capabilities under `rag/capability` and expose resumable upload sessions through `Documents.uploads`. Support idempotent document imports without automatic processing, plus filename and folder-path search with MIME type filters so unprocessed images remain discoverable.

  Allow organizations to read public tenant libraries while requiring super administrators to explicitly select tenant scope before managing them. Keep document processing behind write-access checks without switching the caller's request scope. Release the SDK and host implementation together for the new upload API.

- c5e19d5: Make plugin runtime convergence account for registered API replicas without a fixed registration window. Retain failed rollout outcomes, guard late replica catch-up, allow authorized retirement of offline instances, and synchronize organization plugin removals. Hide manual restart prompts from non-SuperAdmin users while retaining background progress.
- 5aa4692: Ship official Agent plugin imports and resumable plugin installation during system setup in the API and Web application images. Include the shared contracts, plugin SDK, and server changes required by these features.
- 4b7a346: Add plugin installation as the final system setup step, with a paginated marketplace catalog, plugin details, filters, grouping, and selection across pages using Zard UI. Install selected plugins sequentially, skip failures, optionally import the official Agent plugins, and defer runtime activation until the batch finishes. Persist installation progress, resume interrupted work, and enter the organization only after runtime convergence completes.

## 3.19.1

### Patch Changes

- b86bba1: Add resumable personal Bosi onboarding with tenant, organization and user isolation, private workspace preparation, workspace service connections, capability-aware model selection and recoverable template installation. Reuse existing Assistant bindings and persist initialization and welcome progress.

  Add authorized public Assistant name and avatar updates, a Desktop appearance studio with configurable characters, uploaded images and pets, and ChatKit appearance and computer controls. Preserve published configuration when saving profile fields and keep Assistant capability changes behind explicit settings saves.

- b86bba1: Keep scoped Assistant Views open across conversation and Project context changes, and support authorized native file and terminal access. Ship the resource-card, task-type, Assistant appearance and capability settings interfaces with the shared ChatKit 0.10.0 integration.

  Include external API calls in usage views, add execution filters and exports, and present personal consumption as integer points. Fix edited PowerPoint shape serialization and model name editing.

- ada086b: Declare jsdom as a direct Desktop development dependency so isolated installer builds can run the renderer tests without relying on transitive server dependencies. Regenerate the Desktop dependency lock for reproducible CI installs.

  Use ES2020-compatible quote escaping for execution usage CSV exports so the Web production build succeeds without raising its browser library target.

  Exclude test-support directories from the server-ai production compilation so Jest mocks remain available to tests without entering API build output.

- b86bba1: Add execution-scoped model grants, protocol bridges, CLI launchers, budget enforcement, attributed usage settlement and audited reconciliation. Expose the native model SDK and scoped host runner capability, and accept CLI prompt-cache hints without forwarding provider credentials to execution environments.

  Add typed Agent execution results, authorized file delivery and bounded task observation. Preserve background execution during logout, centralize conversation file access, retain explicit Assistant middleware configuration, and allow validated text-only receipts from image-capable tools. Include the API and Web releases required by these shared contracts and runtime changes.

- 91953ce: Rename the task Workbench entry to Project tasks. Keep view tabs and responsive actions within the panel, add drag-to-pan scrolling for task tables and Gantt, and support time-axis zoom independently of hour/day/week granularity.

  Keep the pinned Gantt column header opaque so timeline labels do not show through it during horizontal scrolling.

- b86bba1: Preserve host-provided root font size and corner-radius variables in remote Views. Make shared React theme utilities prefer the corresponding host radius values and clamp fallback radii so compact themes remain valid.

## 3.19.0

### Minor Changes

- e4485ba: Release Bosi Desktop, API and Webapp together for configurable digital experts.

  Bosi can create blank assistants and edit their model, optional capabilities and instructions. Personal profile overrides remain local, while shared assistant settings require workspace edit access and take effect after publishing.

  Add an extensible Assistant capability registry, model and runtime compatibility checks, and configuration APIs with stale-edit protection. Keep cloud computer support in the Pro capability provider, and preserve existing workflow settings when managed capabilities change.

- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

### Patch Changes

- 79cc75a: Publish application Docker images only for their own Changesets. Build scoped candidates, require consumed Changesets for stable releases, and check that shared package releases include their consuming applications.
- ce73ebe: Upgrade the shared ChatKit packages to 0.8.0 across the API, Web and Bosi desktop applications.
- 1e44173: Upgrade ChatKit UI to 0.5.13 and align ChatKit types on 0.5.9 across the host packages. Include the released history loading, reasoning, composer file selector, and plugin-provided approval presentation improvements.
- 7108a25: Publish API and Web candidates together for the shared execution-navigation contract changes.
- c953822: Support the assistant.execution Workbench navigation target and forward embedded ChatKit commands through the current view's authorized host handlers when local navigation is unavailable. Pass exact execution focus and a fresh request ID into the authorized conversation so repeated selections reopen the same record. Preserve the existing agent.workbench.fixed slot and conversation navigation compatibility.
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

- 437dd75: Render schema-driven sliders with minimum, maximum, step and read-only constraints for numeric parser settings.

## 3.18.5

### Patch Changes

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

- 7b97fee: Restore knowledge pipeline source selection and previews, refresh documents immediately after saving, and track background processing failures. Persist imported documents and task bindings atomically, and prevent stale failure callbacks from overwriting a newer document execution.
- 4be390b: Release Xpert 3.18.4 with aligned contracts, plugin-sdk, and Web application versions.

## 3.18.1

### Patch Changes

- e260743: plugin mcp

## 3.18.0

### Minor Changes

- 8e63a8b: Release Xpert 3.18.0.

## 3.17.6

### Patch Changes

- afb69b7: Release Xpert 3.17.6 after publishing the complete Sandbox Runtime image suite.

## 3.17.5

### Patch Changes

- 9e59e41: Add stable tenant- and organization-scoped MCP publication, capability, authentication, execution context, tool result, resource, prompt, app, task, and change-event contracts for the Xpert MCP publishing platform.

  Keep plugin schema contracts on the Zod v3 compatibility API while allowing consumers to install Zod 3.25 or Zod 4.

## 3.17.3

### Patch Changes

- 7b6954a: project

## 3.17.2

### Patch Changes

- fa1306a: Add conditional LLM pricing rules, provider-reported price authority, cache and add-on components, mixed cache-write TTL pricing, recurring daily price windows frozen at invocation start, and component-aware multi-unit usage reporting for specialized models.

## 3.17.0

### Minor Changes

- 747732e: v3.17

## 3.16.0

### Minor Changes

- b800da5: v3.16

## 3.15.16

### Patch Changes

- 0a90701: release 3.15.17

## 3.15.15

### Patch Changes

- 90a268b: Initialize assistant template prompt workflows as reusable workspace commands.

## 3.15.14

### Patch Changes

- 5d4a308: Support multiple provider help links in integration configuration while preserving the legacy single-link fallback.

## 3.15.13

### Patch Changes

- 25664c9: Persist and aggregate conversation task summaries and enable the responsive summary card with resource opening in ClawXpert.

## 3.15.12

### Patch Changes

- b8bac1f: Add system-plugin Sandbox Actions, the action-oriented Sandbox Jobs Core, provider-neutral Runtime Definitions, the minimal Runtime Provider/workspace mapper SPI, Worker heartbeat health, and Browser execution-pool capability discovery.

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

## 3.11.1

### Patch Changes

- 7418eef: version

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

## 3.9.7

### Patch Changes

- 9e37ff9: updates

## 3.9.6

### Patch Changes

- 9a589df: browser automation & ralph loop

## 3.9.5

### Patch Changes

- 4afa718: update chatkit

## 3.9.3

### Patch Changes

- 07057a6: pet of chatkit

## 3.9.0
