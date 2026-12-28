# @xpert-ai/desktop

## 0.7.6

### Patch Changes

- eb7cb66: Share the Explore catalog directories between Cloud and Desktop through organization-scoped remote components. Keep the catalog panels in the remote component package and preserve their instances while switching tabs.
- Updated dependencies [241b4bd]
- Updated dependencies [eb7cb66]
  - @xpert-ai/contracts@3.45.0
  - @xpert-ai/desktop-protocol@0.5.20

## 0.7.5

### Patch Changes

- f1f8c7a: Upgrade the ChatKit UI and types packages to 0.35.1 and refresh the isolated
  application locks for the latest ChatKit release.
- b1ccfee: Open project pipeline business entries in the Assistant Workbench with the resolved View and maximized layout across Cloud and Desktop. Reject legacy pipeline snapshots with an explicit migration message.
- Updated dependencies [f1f8c7a]
- Updated dependencies [b1ccfee]
  - @xpert-ai/contracts@3.44.5
  - @xpert-ai/desktop-protocol@0.5.19

## 0.7.4

### Patch Changes

- ce12b68: Expose manual project creation and installed application teams through authenticated AI project routes. Keep the dialog in ChatKit and use the existing Web and Desktop Workbench command only to reopen the originating view after creation.
- e70ee1f: Upgrade the ChatKit packages to 0.35.0 for Workbench view starters, clearer
  project-view access failures, backend error details and active-run controls.
- Updated dependencies [ce12b68]
- Updated dependencies [e70ee1f]
  - @xpert-ai/contracts@3.44.4
  - @xpert-ai/desktop-protocol@0.5.18

## 0.7.3

### Patch Changes

- 396bb3c: Open Sharing & access from assistant menus in Cloud and Desktop. Review inherited access and save member and group grants independently of draft publication using the same editor as organization apps. Workspace managers can share experts with active members without joining the organization directory. Explicitly suspended memberships remain blocked, and permission denials are shown separately from loading failures.

  Manage web app access, DingTalk, previews, QR codes, embeds, the API and scoped keys from the same assistant settings view. Duplicate assistants and export or replace saved drafts with revision checks, independently of publication.

- 90b8118: Upgrade the ChatKit packages to 0.34.0 for Workbench URL starters, permissioned
  terminal navigation and live subagent transcript updates. Include the new
  conversation recovery and project access behavior in the application images.
- Updated dependencies [90b8118]
  - @xpert-ai/contracts@3.44.3
  - @xpert-ai/desktop-protocol@0.5.17

## 0.7.2

### Patch Changes

- 82fcc75: Offer native Apple silicon updates when Bosi runs under Rosetta, including a DMG download for the current version.
- 4bcdd71: Show installed application experts and support requesting, reviewing and managing usage access in Bosi.

  Keep configuration, updates and reset previews in the installed app dialog and protect unsaved edits.

- b8223da: Upgrade ChatKit UI and types to 0.33.1. Match plan approvals to their tool calls,
  keep Workbench recovery available after project access is denied, and refresh
  stale widgets without interrupting an active reply.
- Updated dependencies [b8223da]
  - @xpert-ai/contracts@3.44.2
  - @xpert-ai/desktop-protocol@0.5.16

## 0.7.1

### Patch Changes

- 791f540: Fix Bosi startup on macOS, Windows and Linux by including the ID generator and ChatKit runtime code used by model settings in the desktop app.

## 0.7.0

### Minor Changes

- bbb1179: Show remaining usage in the sidebar, support membership purchases on Pro servers, and manage personal model provider connections in Desktop. View platform-managed plan connections, included models and their availability alongside personal connections. SchemaForm can retain or replace stored keys. Private connection edits keep saved keys on the server and require new keys when the destination changes.

### Patch Changes

- 08d47de: Resume the last workspace, assistant, group or project after restarting Desktop, including task and configuration tabs for each project.
- 84c4161: Upgrade the shared ChatKit packages to 0.33.0. Users can follow the assistant's
  default model and preview project setup before creation. Deploy the matching
  project APIs and enable the Office preview views for document previews.
- Updated dependencies [84c4161]
- Updated dependencies [9865f01]
  - @xpert-ai/contracts@3.44.1
  - @xpert-ai/desktop-protocol@0.5.15

## 0.6.2

### Patch Changes

- edd5e08: Update the shared ChatKit packages to 0.32.0. Workbench now retains drafts and
  selections when views reopen and offers recovery for stalled conversations.
  Resource cards can use the server action gateway to refresh, quote, review and
  confirm actions. Deploy the matching API with Cloud to enable these actions.
- Updated dependencies [edd5e08]
- Updated dependencies [bfe33bc]
  - @xpert-ai/contracts@3.44.0
  - @xpert-ai/desktop-protocol@0.5.14

## 0.6.1

### Patch Changes

- 3693b29: Let capability providers supply localized examples, usage notes and related capabilities. Browse these by purpose in Assistant settings without changing the draft.
- aba0c38: Use the shared Bosi capability catalog, show built-in capabilities as enabled, and respect native tool availability while preserving saved initialization choices.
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

- 5eef8a0: Unify the project task list and tree in Tasks, with hierarchy and flat grouping options. Remove the Files tab from Web and Bosi project navigation, keep existing Web file links working, and load project Library views and editors in Bosi.
- be1e300: Complete Hugeicons Free Stroke Rounded migration across Cloud business pages, dynamic navigation, shared Formly controls, file-type glyphs, Desktop, shared React controls and built-in remote views. Preserve icon direction, loading/selection/copy feedback, inherited foreground and accessible labels. Keep brand/plugin assets, avatars, specialized diagrams and ChatKit-JS unchanged, with legacy caller-provided icon interfaces still supported.
- Updated dependencies [3693b29]
- Updated dependencies [5088357]
- Updated dependencies [2d92230]
  - @xpert-ai/contracts@3.43.1
  - @xpert-ai/desktop-protocol@0.5.13

## 0.6.0

### Minor Changes

- 7a256e3: Add Experts and Projects navigation with workspace-filtered experts and authorized projects grouped by type. Open a native project page that embeds the existing task/pipeline and configuration Workbench Views in sandboxed iframes. Preserve authorized View actions, skill uploads and execution navigation. Open project experts and task conversations in project-scoped ChatKit, with a return path that preserves the project page state. Keep credentials in the Desktop host and remove whole-Web-page embedding.

  Open organization choices directly from the sidebar header, keep organization switching out of the expert filter, and replace the filter with inline conversation search while searching.

### Patch Changes

- d0fd5de: Show plan balances and recent token/point usage in a compact, density-aware overview, with collapsible period history and unchanged billing APIs.
- 7a256e3: Add project directory display and sorting settings with organization/account-scoped local persistence. Support grouped or merged lists, recent-update sorting, and manual ordering by drag or keyboard. Add native general-project creation with organization-scoped authorization, duplicate-submission protection, and navigation to the created project. Keep toolbar and project rows aligned with theme density.
- 7a256e3: Open the project's shared default assistant directly in a ChatKit popover without displacing the active project view. Project managers can select and save the default entry from bound experts. Keep each member's execution permissions and conversation separate, and preserve the conversation when the popover is closed and reopened.
- 7a256e3: Restore configured project expert avatars using the shared assistant presentation, and distinguish overview metrics with theme-aware category colors.
- 7a256e3: Add persistent project pins and a hover preview with title, last update and project type. Remove overview metric card background tints.
- 7a256e3: Remove the separate project Assets tab and replace the indexed-assets metric with the project conversation total. Keep the shared Files Workbench View and existing backend asset records unchanged.
- 7a256e3: Compact the sidebar header into four rows and combine expert filtering, counts and list actions into one toolbar. Keep search in the same row and hide secondary counts in narrow sidebars. Use desktop theme density for organization controls, navigation tabs and expert/project toolbars.

  Let organization names use the full sidebar width and workspace labels fill the remaining toolbar width, with trailing chevrons aligned to the right. Prioritize opening menus over background list refreshes. Use the same density tokens for compact single-line project rows and group spacing.

- e82a6fa: Return persisted Project Pipeline error and end events to the initiating Assistant conversation, independently notify the initiating account, and expose authorized read/present tools for committed output references. Background delivery shares existing thread admission, preserves user stops and credential audiences, and reconciles durable execution identities without replaying uncertain turns.

  Centralize cumulative user-notification protocol profiles and client preference order in a shared contract. Use versioned names across the server, Web and Desktop; preserve existing wire profiles and notification behavior while adding v4 pipeline events. Replace feature-named Accept exports with USER_NOTIFICATION_ACCEPT_V1 through USER_NOTIFICATION_ACCEPT_V4 and the current USER_NOTIFICATION_ACCEPT default.

- 7a256e3: Extract the ChatKit file browser into a platform-owned Workbench View shared by Project and Agent hosts. Replace duplicate project file panels with the iframe entry and retain domain authorization, bounded file transfer, managed project content, and extensible volume bindings. ChatKit source remains unchanged.

  Unify Web project navigation around the shared Files view and four overview metrics: tasks, project experts, project conversations, and automations. Preserve existing asset records and legacy asset links through a redirect.

- Updated dependencies [e82a6fa]
- Updated dependencies [fd30d53]
  - @xpert-ai/contracts@3.43.0
  - @xpert-ai/desktop-protocol@0.5.12

## 0.5.10

### Patch Changes

- 99905fb: Repair Desktop catalog integration validation after adding application notification settings. Load real local renderer dependencies and cover scoped notification reads, saves, and failures so candidate builds validate the complete catalog flow.
- bda34d8: Complete English, Traditional Chinese, and Japanese translations for approval notification settings and unavailable channels, keeping all desktop language catalogs aligned.
  - @xpert-ai/desktop-protocol@0.5.11

## 0.5.9

### Patch Changes

- f28f4ca: Complete the plugin capability labels for applications, project applications and project types so Desktop builds against the shared contract and displays localized category names.
- 8568772: Prevent the macOS Activity Island and Agent Dock from reopening during update installation. Restore the windows if installation fails so the update can be retried.

## 0.5.8

### Patch Changes

- @xpert-ai/desktop-protocol@0.5.10

## 0.5.7

### Patch Changes

- 9046284: Explain when an account can access an organization but has not joined it as a member. Preserve group authorization, show a clear sidebar notice with a refresh action, and pause automatic group-list retries until the user checks again.
- 3029b15: Use Bosi’s Back and Forward buttons to revisit conversations and project pipeline executions. Opening an execution selects its Assistant in the sidebar. Returning restores the source conversation, pipeline round and node.
- 9046284: Keep Bosi setup accessible from a standard assistant sidebar row after reopening another conversation. Resume the current user's organization-scoped initialization, preserve existing assistant actions after completion, and avoid duplicate entries or synthetic conversation identities.
- eaa6101: Upgrade ChatKit to 0.30.0 across Cloud, Bosi Desktop, server contracts and the
  draft plugin. Include semantic tool timelines and image previews, side-chat
  lifecycle menus and numbered titles, improved Workbench tabs and launcher,
  and stable hosted-session renewal. Keep workspace and all deployment locks
  aligned with the published packages.
- 2e24728: Assign human pipeline gates to organization accounts, user groups, or project roles in Web and Bosi application settings. The platform resolves eligible accounts for personal notifications and verifies current membership before accepting a decision. Existing applications can retain their saved user assignments.
  - @xpert-ai/desktop-protocol@0.5.9

## 0.5.6

### Patch Changes

- a90530c: Restore cross-platform Bosi builds by loading the catalog cache in the app activation regression test.
- df35a6f: Keep packaging dependency test logs in the test runner's diagnostic channel to prevent intermittent CI reporting failures.
- 261e450: Upgrade ChatKit UI to 0.29.0 with Xpert SDK 0.30.0, retaining the compatible
  0.28.0 Angular, Web Component, shared runtime and type packages across Cloud,
  Bosi Desktop and server contracts. Route writable spreadsheet files to installed
  editor plugins and include follow-up recovery fixes, with consistent dependency
  versions across workspace and deployment locks.
- c31355b: Show the reconnect action for a chat frame timeout or a failed session request. Keep conversation and tool errors inside the chat.
- 0709c7d: Align Bosi template overview and readiness responses with the current public contract. Stop requiring removed memory fields so current templates can be inspected and installed, and omit legacy memory contents and counts from renderer IPC responses.
  - @xpert-ai/desktop-protocol@0.5.8

## 0.5.5

### Patch Changes

- 116210a: Configure organization approvers and authorized analytics queries when installing an app in Bosi. Administrators can also complete settings on existing installations without recreating assistants or projects.
- 338aa7c: Use ChatKit types 0.24.1 and UI 0.27.1 to keep background activities such as title generation out of live and reopened conversations.
  - @xpert-ai/desktop-protocol@0.5.7

## 0.5.4

### Patch Changes

- 9b5c471: Upgrade the ChatKit dependency family to UI 0.27.0 and types 0.24.0, with Angular 0.18.6, web component 0.19.6 and web shared 0.18.6. Align development, API, Web and Desktop locks so Widgets use the released shared primitives and inherit ChatKit theme and density consistently.
  - @xpert-ai/desktop-protocol@0.5.6

## 0.5.3

### Patch Changes

- ddeee0f: Update ChatKit shared types to 0.23.1 and UI to 0.26.1, keeping workspace,
  API, Web and Desktop dependency locks aligned with the latest stable releases.
  - @xpert-ai/desktop-protocol@0.5.5

## 0.5.2

### Patch Changes

- @xpert-ai/desktop-protocol@0.5.4

## 0.5.1

### Patch Changes

- 60a5eeb: Complete Japanese translations for notification delivery preferences.
  Correct the isolated contracts package exports so Bosi builds resolve the emitted
  runtime bundle instead of looking for a nested dist directory.
- 55991d5: Route desktop updates by network exit region, fall back between Aliyun OSS and GitHub, and check GitHub on manual checks when the mirror has no newer version.
- f417c34: Upgrade ChatKit UI to 0.26.0 and shared types to 0.23.0, with compatible Angular,
  Web Component and Web Shared packages. Bring compact file resource cards,
  document plugin navigation and published child-assistant tool details to Cloud
  and Bosi, keeping workspace and deployment dependency resolutions aligned.
  - @xpert-ai/desktop-protocol@0.5.3

## 0.5.0

### Minor Changes

- 291d42f: Choose your language on first launch, browse assistants by workspace, and return to your last conversation. Install organization plugins, use them in chat, and manage workspace connectors from Discovery.

  On macOS, follow activity and pending requests in the Activity Island, open assistants from the Agent Dock, and grant an assistant control of a window you select.

## 0.4.3

### Patch Changes

- @xpert-ai/desktop-protocol@0.5.2

## 0.4.2

### Patch Changes

- bfe1c41: Discover stable updates and download the matching installer from the configured Bosi OSS release mirror.

## 0.4.1

### Patch Changes

- c238eb6: Update the coordinated ChatKit packages for shared resource navigation, provider icons, editable prompt drafts, and Remote View OAuth popups. Align the workspace, API, Web and Desktop dependency locks with the published release.
- 7c65f33: Size the scheduled-task completion notice to its content and align the close button at the trailing edge.
- 90b9f29: Observe background LangGraph checkpoint rejections immediately while preserving the original failure for graph execution to report. Carry the pinned patch and matching locks through API, Web and Desktop dependency preparation.

  Backport only the rejection-observation fix from [langgraphjs#2969](https://github.com/langchain-ai/langgraphjs/pull/2969) to LangGraph 0.4.7. Track the deferred official-version migration and patch removal criteria in `patches/README.md`.
  - @xpert-ai/desktop-protocol@0.5.1

## 0.4.0

### Minor Changes

- 3c37f0f: Support native Windows PowerShell commands in Bosi with platform discovery, Windows working directories, per-command approval, and Job Object supervision for cancellation and descendant completion.

### Patch Changes

- 7fa90aa: Bridge source Artifact grant management from embedded authoring Views through the authenticated Cloud and Bosi hosts. Validate the current Assistant, canonical source Project, declared View commands/actions and account continuity before forwarding requests. Keep login credentials inside the host and return only domain responses; group hosts do not expose source-management authority.
- fc9bd43: Export Desktop's voice control and unread Assistant summary types from the public contracts entry point. Use package imports throughout Desktop instead of reaching into contracts source files, including notification parsers and Assistant ordering.
- e1df3f7: Show Assistant avatars in the new group dialog using the shared avatar renderer and public group candidate types.
- b710ee8: Build and ship the Windows Shell supervisor ahead of execution instead of compiling it for every command. Require an explicit launch handshake so cancellation or worker loss during startup cannot run the command, while retaining Job Object completion checks.
- 31fa495: Add explicit group analysis consent, exact published binding delegation, scoped resource query tools, execution audits and post-query/publication authorization checks. Keep existing read grants view-only and preserve upstream viewer data permissions.

  Resolve analytics from the existing Artifact Type registration and execute through Analytics Runtime independently of presentation providers. Share fixed-version content checks between viewing and analysis, retain domain parameter constraints, and keep group execution APIs internal to the host.

- 219faae: Upgrade ChatKit UI to 0.22.0 and shared types to 0.20.3 for governed shared resources and Workbench navigation. Align the workspace, API, Web and Desktop dependency locks with the published releases.
- 2e4aee4: Load built-in PowerShell modules directly so Windows Shell commands do not time out while scanning unrelated modules with a cold analysis cache.
- Updated dependencies [3c37f0f]
  - @xpert-ai/desktop-protocol@0.5.0

## 0.3.22

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.9

## 0.3.21

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.8

## 0.3.20

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.7

## 0.3.19

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.6

## 0.3.18

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.5

## 0.3.17

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.4

## 0.3.16

### Patch Changes

- 9957882: Update ChatKit UI to 0.21.1 and shared types to 0.20.1, including the UI's Xpert SDK 0.20.1 dependency. Align workspace, API, Web and Desktop dependency locks for the latest chat header, compact composer, follow-up queue and conversation loading improvements.
- 84156d0: Update ChatKit Angular to 0.18.1, types to 0.20.0, UI to 0.21.0, web component to 0.19.1, and web shared to 0.18.2. Align workspace, API, web, and desktop dependency locks with these releases.
  - @xpert-ai/desktop-protocol@0.4.3

## 0.3.15

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.2

## 0.3.14

### Patch Changes

- @xpert-ai/desktop-protocol@0.4.1

## 0.3.13

### Patch Changes

- 5a717bb: Run supervisor parity checks before Desktop workspace isolation, restrict process-group tests to POSIX platforms, and update electron-builder to detect pnpm workspaces without relying on POSIX pwd output.
- 2004c43: Update ChatKit UI to 0.19.1 and web-shared to 0.18.1, including the UI's required Xpert SDK 0.18.0 dependency. Keep workspace, API, Web and Desktop dependency locks aligned.
- 89e7398: Update ChatKit UI to 0.19.2 and types to 0.19.1 with Xpert SDK 0.19.0, including stable run controls during reconnects, Workbench view layouts and content navigation, and notification dismissal fixes. Keep workspace, API, Web and Desktop dependency locks aligned.
- Updated dependencies [4820bf3]
- Updated dependencies [47c4d17]
  - @xpert-ai/desktop-protocol@0.4.0

## 0.3.12

### Patch Changes

- @xpert-ai/desktop-protocol@0.3.11

## 0.3.11

### Patch Changes

- a256e38: Use packaged service defaults for blank connection fields and certificate checks, derive ChatKit from the Web URL, and expose customer-specific default URLs through the desktop build workflow.
- 32d695d: Withdraw API replicas from readiness-aware ingress before draining, refresh plugin admission independently of rollout bookkeeping, and expose validation and lease diagnostics. Preserve structured runtime errors in Desktop with bounded recovery for safe requests and clear recovered session errors. Compose deployments must route all API ingress through the new readiness-aware gateway.

  Give admission monitoring an independent provider lifecycle, validate a configurable ingress propagation budget, and distinguish runtime completion from ingress acknowledgement.

  Keep authenticated readiness independent of tenant settings, bound Redis cache reads and writes with database fallback, and stop queuing cache calls while timed-out operations remain pending.
  - @xpert-ai/desktop-protocol@0.3.10

## 0.3.10

### Patch Changes

- f15330e: Refresh the coordinated ChatKit package locks to the latest compatible published patches. Align transitive-only ChatKit dependencies in Desktop with the selected versions while preserving the workspace's dependency and override policies.
- a851fb5: Report recording startup without exposing a capture ID until the server creation callback completes. Preserve scope isolation and retryable cached recordings when startup fails.
  - @xpert-ai/desktop-protocol@0.3.9

## 0.3.9

### Patch Changes

- f0590e2: Upgrade ChatKit dependencies to 0.17.0, including the UI's Xpert SDK 0.15.0 dependency, and align workspace, API, Web and Desktop lockfiles.
- 138821f: Allow Assistant templates to select an authorized language model without requiring a Primary configuration. Resolve existing bindings and eligible defaults from the governed model catalog, preserve model options, and revalidate access before installation.
- d3ad3a5: Refresh the Cloud assistant sidebar after successful template installation. Preserve installation history while reporting current target availability, disable opening deleted or inaccessible assistants in Cloud and Desktop, and clear stale opening errors when starting another installation. Keep interrupted-request recovery and idempotency intact.
  - @xpert-ai/desktop-protocol@0.3.8

## 0.3.8

### Patch Changes

- ba77738: Allow compatible ChatKit patches within the current minor line and provide an explicit dependency refresh command that keeps workspace and deployment locks aligned. Docker builds continue to use frozen locks.
  - @xpert-ai/desktop-protocol@0.3.7

## 0.3.7

### Patch Changes

- 02345e3: Upgrade all shared ChatKit packages to 0.16.0 and align workspace, API, Web, and Desktop dependency locks. Include floating Workbench chat, image reference thumbnails, and the latest message interaction and workspace preview improvements.
  - @xpert-ai/desktop-protocol@0.3.6

## 0.3.6

### Patch Changes

- ddeb74f: Upgrade the shared ChatKit catalog to 0.15.0 and align workspace and deployment locks. Deliver selected-plugin skill command shortcuts, descriptive subcommand labels, theme-aware code blocks, and concise external Assistant messages alongside the authorized command execution and template sub-agent Sandbox provider fixes.
- 616bab6: Keep the Desktop ChatKit accent color synchronized with the selected Assistant's avatar color, including changes after the chat loads. Group conversations and Assistants without an avatar color retain the configured theme fallback.
- 2a64d9c: Keep template cards stable when the desktop app returns to the foreground. Templates refresh only on explicit refresh or scope/language changes; manual refresh retains visible cards until all replacement template pages are ready. Other discovery tabs retain their existing activation updates.
- 2f69532: Add English, Simplified Chinese, Traditional Chinese, and Japanese translations for invalid group candidate responses, restoring Desktop translation coverage and release builds.
- 1a60257: Include published Agents from organization-shared workspaces in group invitation candidates while preserving tenant, organization, group-owner, and authoring permission boundaries. Show only the latest Agent versions and exclude active group members, including other versions of an Agent already in the group, before pagination.

  Apply stable database pagination and let Desktop load all candidate pages. The API keeps its array response and accepts optional limit and offset parameters; the ChatKit load-more interface requires the matching SDK and ChatKit releases.
  - @xpert-ai/desktop-protocol@0.3.5

## 0.3.5

### Patch Changes

- 453be50: Include the Assistant template installation and lifecycle updates in Bosi Desktop installers, with resumable installation, dependency setup, capability and routine overviews, activity history, publication, and upgrades.

  Include the shared template installation client in isolated installer builds and translate invalid template requirements errors.

## 0.3.4

### Patch Changes

- @xpert-ai/desktop-protocol@0.3.4

## 0.3.3

### Patch Changes

- dd9fe6b: Add native Settings, Check for updates and Sign out menu actions, disable Developer Tools in packaged apps, and publish verified stable Bosi releases automatically.
- dd9fe6b: Restore the last visited Assistant and conversation when reopening Bosi. Keep navigation scoped to the service, tenant, account and organization, and fall back to a new chat when the remembered conversation is no longer accessible.
  - @xpert-ai/desktop-protocol@0.3.3

## 0.3.2

### Patch Changes

- e42fc94: Make tenant and organization Agent Plugin installations directly available in the ChatKit Plugins menu. Remove workspace publishing and addition from Cloud and Desktop, prepare selected runtime resources on demand, and retain existing conversation versions, expert mappings and Connector configuration.

  Tenant packages inherit into organizations without sharing Connector credentials. Existing databases created with the original Agent Plugin SQL schema should apply `20261012-agent-plugin-installation-scope.sql` to allow tenant-scoped records.

- 7de8eae: Update ChatKit packages to 0.14.2 to preserve pending project confirmation when restoring conversations, and synchronize the API, Web and Desktop deployment lockfiles.
- d9db433: Align desktop application setup with Xpert tool requirements: select existing configurations, create or edit app-managed tools, resume or discard unfinished configuration, and submit validated tool selections during installation. Show actionable server validation errors.
- d9db433: Reuse the desktop model cascader across application, template and assistant settings with custom field labels. Preserve authorized provider logos from Xpert, connection, capability and context metadata for model search and comparison without exposing credentials or changing installation selections.

  Keep the portaled model list scrollable inside desktop dialogs while preserving focus and background scroll locking.

- f816d25: Update the ChatKit packages consumed by Xpert to 0.14.1 and synchronize the API, Web and Desktop deployment lockfiles.
  - @xpert-ai/desktop-protocol@0.3.2

## 0.3.1

### Patch Changes

- 47db99b: Improve macOS recording reliability with a private, hardware-clocked Core Audio tap that starts during system silence and follows the negotiated sample rate. Preserve audio buffer ownership, bound queued input, and separate device startup from first-frame timeouts. Handle cancellation and blocked device shutdown, preserve actionable permission errors, and finish saving stopped captures before removing delivered audio from the cache. Keep synthetic test modes out of the shipped recorder and document packaged app launch requirements for correct macOS permission attribution.
- a4dced5: Reuse catalog results and pending requests while the discovery dialog is open, preserve the plugin workspace and list when switching tabs, and avoid remounting the catalog when returning from details. Refresh affected catalogs after installation and keep cached application and expert access status synchronized with setup results. Reset the cache when the account or organization changes.
- 480ec3e: Fix Desktop dialog background flicker during foreground hover animations by blurring the background content instead of sampling it through a fullscreen backdrop filter. Preserve live background blur, nested dialog layering and card glass effects, and restore the unfiltered background when dialogs close.

  Pause pointer-following avatars behind modal dialogs without resetting their pose, resume them when uncovered, and avoid redundant SVG transform updates. Add regression coverage for modal visibility, foreground avatars and animation cleanup.

- ba7e09f: Fix Desktop candidate build selection after synchronizing released versions from main while retaining pending Changesets. Keep stable release consumption checks and request new candidate installers with the repaired release pipeline.
- e55a7dc: Improve application marketplace cards in Web and Desktop with full-bleed previews, app logos and compact translucent glass overlays. Reveal descriptions and actions on hover or keyboard focus, keep them available on touch devices, and size cards to prevent internal vertical scrolling or clipped actions at narrow widths. Use fixed-size panels with transform animations and matching loading placeholders.

  Preserve validated image, SVG and emoji application icons in the Desktop catalog and setup details, provide preview and logo fallbacks, and show publisher and tag information in application details. Add catalog regression coverage for supported icons and rejected URLs.

- 9286a0f: Refine marketplace application cards with theme-aware translucent gradients, compact logos, and cover-aligned blur layers that stay aligned while details expand. Improve dark-theme text contrast and keep the web card glass independent of backdrop sampling.
- Updated dependencies [75f1cd3]
  - @xpert-ai/desktop-protocol@0.3.1

## 0.3.0

### Minor Changes

- 4fff330: Upgrade the shared ChatKit packages to 0.13.0 across Cloud, Desktop and server-side chat contracts, keeping workspace and deployment dependency locks aligned.

  Support shared group conversations with human and digital expert participants through the existing ChatKit chat, composer, header and workbench. Include participant-aware messages, member management and links to digital expert execution conversations, along with the new-tab workbench fallback and model names in context usage information.

### Patch Changes

- 074fe87: Resolve macOS signing entitlement files from the Desktop app directory so certificate-signed CI installers can read the app and helper permissions from the isolated workspace.
- 1d82d89: Fix Bosi installer builds on all platforms by resolving the signing verification hook from the Desktop app directory. Preserve microphone entitlements in ad-hoc macOS builds so audio capture passes the same signing checks as certificate-signed builds.
- 1df2927: Allow certificate-free ad-hoc macOS signing in pull-request builds so the packaged app, Electron helpers and native recorder pass the audio entitlement checks. Keep certificate secrets restricted to branch builds.
- 17e0342: Add a generic, user-initiated microphone and system-audio capture capability on macOS 15+. Deliver versioned capture events and WAV chunks to callbacks declared by the requesting plugin View, with encrypted local buffering, resumable delivery, device ownership checks, and shutdown on sleep or account changes. Keep application workflows in plugins and publish the shared command and delivery contracts.
- b7b2dd1: Include microphone entitlements in macOS app and helper signatures and verify packaged audio executables after signing. Share native microphone permission checks between realtime voice and plugin audio capture, report signing and consent failures before opening a voice session, and detect missing input or sustained digital silence during calls without treating intentional mute as a fault. Distinguish system-audio permission failures from microphone failures.
- 7b1c018: Fix missing Assistant avatars imported from templates in Desktop by preserving validated inline image Data URLs in Assistant lists and template/expert catalogs. Share avatar URL normalization, enforce the existing 5 MiB avatar limit for embedded images, and retain emoji and default-avatar fallbacks for unsupported URLs.
- 4d2d5ae: Show the current organization's unread Assistant message total on the macOS Dock icon. Share a main-process activity snapshot with the sidebar, keep polling while the window is hidden or closed, and refresh after messages are marked read. Clear counts on account, organization, or server changes, reject stale responses, and avoid double-counting local Assistant copies.
- Updated dependencies [17e0342]
  - @xpert-ai/desktop-protocol@0.3.0

## 0.2.1

### Patch Changes

- b86bba1: Add resumable personal Bosi onboarding with tenant, organization and user isolation, private workspace preparation, workspace service connections, capability-aware model selection and recoverable template installation. Reuse existing Assistant bindings and persist initialization and welcome progress.

  Add authorized public Assistant name and avatar updates, a Desktop appearance studio with configurable characters, uploaded images and pets, and ChatKit appearance and computer controls. Preserve published configuration when saving profile fields and keep Assistant capability changes behind explicit settings saves.

- 01fd502: Add the on-demand Conversation Map Workbench View with shared shadcn controls, React Flow layouts, searchable conversation and branch navigation, and host-backed display preferences. Include compact directory rows, content-sized cards, accessible action tooltips, and reproducible source builds.

  Use `agent.workbench` as the canonical Assistant Workbench slot. Normalize legacy `agent.workbench.fixed` and `agent.workbench.main` requests and plugin declarations at the host boundary, preserving authorization and opening preferences without duplicate views.

- b86bba1: Ship grouped Desktop settings, usage and integer-point views, account registration entry points, and language initialization from system and account preferences. Preserve preferences when Keychain access is denied and retain existing conversation appearance choices while defaulting new users to bubble mode.

  Refresh the Assistant list on native window activation without refreshing it when focus moves between the sidebar and conversation. Upgrade the embedded ChatKit integration to the shared 0.10.0 release.

- ada086b: Declare jsdom as a direct Desktop development dependency so isolated installer builds can run the renderer tests without relying on transitive server dependencies. Regenerate the Desktop dependency lock for reproducible CI installs.

  Use ES2020-compatible quote escaping for execution usage CSV exports so the Web production build succeeds without raising its browser library target.

  Exclude test-support directories from the server-ai production compilation so Jest mocks remain available to tests without entering API build output.

- b86bba1: Preserve host-provided root font size and corner-radius variables in remote Views. Make shared React theme utilities prefer the corresponding host radius values and clamp fallback radii so compact themes remain valid.
  - @xpert-ai/desktop-protocol@0.2.1

## 0.2.0

### Minor Changes

- e4485ba: Release Bosi Desktop, API and Webapp together for configurable digital experts.

  Bosi can create blank assistants and edit their model, optional capabilities and instructions. Personal profile overrides remain local, while shared assistant settings require workspace edit access and take effect after publishing.

  Add an extensible Assistant capability registry, model and runtime compatibility checks, and configuration APIs with stale-edit protection. Keep cloud computer support in the Pro capability provider, and preserve existing workflow settings when managed capabilities change.

- cf671da: Add desktop update discovery, a sidebar download button with live progress, and explicit install/restart confirmation. Publish verified update feeds per operating system and architecture alongside stable release installers.
- 99d09ec: Release a coordinated minor update across all Xpert workspace packages, including the API, Web and Bosi applications, shared SDK and contracts, backend and UI libraries, bundled plugins, sandbox runtimes and documentation.

### Patch Changes

- 43d9c79: Default Bosi connections to the hosted Xpert API, Web and ChatKit deployments, and support customer-specific URLs embedded at build time through environment variables or a JSON file. Preserve saved connections and support API endpoints with or without the /api suffix.
- cbeb150: Fix Desktop installer builds when signing secrets are unset, keep Linux x64 artifact names consistent, and make Shell authorization tests independent of the build host's home directory.
- cccbc9d: Build Bosi installers for macOS, Windows and Linux on x64 and arm64 with Changesets-controlled candidate and stable releases.

  Complete Traditional Chinese and Japanese translations for local Shell permissions so release validation covers every supported language.

  Declare the document preview dependency required by standalone Desktop builds.

- 0d6f2d3: Support trusted private deployments with an opt-in connection setting for untrusted service certificates. Apply the setting only to configured API, Web and ChatKit hosts, including Desktop Shell connections, and reset connections when the policy changes.

  Check service certificates independently of this setting and show non-blocking warnings with specific certificate or network errors. Keep certificate warnings visible when connections are allowed, while preserving normal certificate validation by default.

- ce73ebe: Upgrade the shared ChatKit packages to 0.8.0 across the API, Web and Bosi desktop applications.
- Updated dependencies [99d09ec]
  - @xpert-ai/desktop-protocol@0.2.0
