# AGENTS Guide for Xpert

This repo uses NestJS + TypeORM on the server and Angular (standalone, signals, new control flow) on the client. Resolve dependency versions from the root package.json. Follow these rules when extending the codebase.

## General

- Golden rule: before adding or modifying important platform functionality in Xpert, including middleware, entities and jobs, explain the necessity, proposed changes and impact, and obtain the user's review and explicit approval. Existing approval applies only to the agreed scope.
- Run pnpm commands through Corepack so the repo's `packageManager` is honored. Use `corepack pnpm ...` instead of bare `pnpm ...`; this repo currently expects `pnpm@10.24.0`, and using another pnpm version can rebuild an incompatible `node_modules` layout.
- Golden rule: code files must not exceed 1,000 lines; when a file reaches that threshold, review its responsibilities and refactor coherent functionality into focused modules.
- Golden rule: prefer writing Tailwind utility classes directly on HTML elements. Only extract component CSS when inline utilities are impractical, such as `:host`, pseudo-elements, or other selector-driven cases.
- Use the existing z-xxx components from @xpert-ai/headless-ui and Tailwind CSS v4. Follow the component and token selection priority in docs/en/guides/ui-token-guidance.mdx and docs/zh-Hans/guides/ui-token-guidance.mdx.
- Use standalone Angular components with signals, the new control flow like `@for/@if`, and reactive forms. Keep templates Tailwind-first.
- Keep comments succinct; add only when clarifying non-obvious logic.
- For high-risk infrastructure or orchestration files, add a short top-of-file comment only when the file carries non-obvious constraints, historical failure modes, or compatibility invariants. Prefer `Why this exists:` or `Invariants:` over generic responsibility summaries. Keep it to 3-6 high-signal lines and keep it aligned with the code and tests.
- Never use `as any`.
- Never cast `unknown` or broad values to `Record<string, unknown>`, and never introduce generic `asRecord()`-style helpers to bypass type checking.
- Narrow `unknown` values with explicit type guards and property-level structural checks; only cast to a specific interface after those checks.
- Keep property-level readers and structural checks at trust boundaries only, such as API bodies, external package metadata, and JSON columns read from persistence. After a boundary parser/type guard returns a concrete shared-contract type, downstream services should use typed fields directly instead of continuing to call `read*()` helpers. If a service still needs property-level readers, move that parsing earlier or introduce a typed boundary parser first.
- Never guess types, categories, or payload meaning from names, display text, localized copy, sample data, or incidental field combinations. Logic that depends on machine-readable distinctions must use explicit typed fields defined in shared contracts, such as discriminated unions or a stable `type`.
- If the required discriminator or type is missing, do not invent one locally and do not hard-code heuristic detection. Add the type to the shared contract first, or pause and confirm the new type before implementing downstream filtering, routing, rendering, or business logic.

## Application, workspace and business data lifecycles

**应用负责管理自身的生命周期，工作空间负责承载应用资源，业务数据拥有独立且受保护的生命周期。**

- Applications own initialization, repair and reset. A dedicated workspace hosts resources and delegates installation changes to the application domain. Keep personal and organization installations isolated.
- Use application upgrades to keep the current installation, resources and business associations. Explain the effects of a reset before deleting a dedicated workspace.
- On reset, check references and coordinate concurrent writers in the same transaction. Delete an unused installation. Archive a referenced installation under its original ID, clear obsolete resource bindings and preserve business history. A fresh initialization gets a new ID and must never adopt old projects, appointments, pipeline bindings or delivery records.
- Business data removal requires an explicit decision by its owning domain. Review cascade effects before changing workspace deletion or application cleanup.

## Plugin SDK and Contracts change review

- `packages/plugin-sdk` and `packages/contracts` define shared contracts between the host, plugins and clients. Change them cautiously and prefer existing interfaces and semantics. For performance work, assess queries, batching and internal implementation before extending a public contract.
- Any change to either package, including optional methods, optional fields and other backward-compatible additions, requires explicit user review and approval before implementation. Present a concrete, reviewable proposal covering the actual consumer, necessity, proposed signatures or diff, responsibility boundaries relative to existing APIs, authorization semantics, compatibility impact and alternatives that preserve the contract.
- General authorization for a feature or performance task does not approve shared-contract changes. Do not request approval again for the same explicitly approved design and scope; submit changes in contract scope or semantics for renewed review.
- Continue read-only analysis and independent work while review is pending. Do not bypass review of an unapproved contract change through plugin-local host interface extensions, type assertions or dynamic method detection.

## SDK type documentation

- SDK type definitions belong to the abstract contract layer. Comments on types, interfaces, properties and methods should describe only their role, responsibilities, scope, semantic boundaries and required principles.
- Document every enum member and literal union value individually. Each comment should explain the value's role in the contract and the principles governing its selection or use.
- Keep invocation steps, usage examples, specific UI purposes, host or plugin workflows, fallback mechanisms and other usage or implementation details out of type comments. Put them in implementation code or usage documentation.
- Keep comments concise and add only essential semantics that the declaration cannot express. Do not repeat names or type information, or present one implementation's behavior as a universal contract.

## Agent autonomy and middleware boundaries

- **Obtain explicit user approval before adding or modifying `wrapToolCall` or `wrapModelCall`.** Avoid adding either hook by default in the platform and its plugins. This rule covers every change, including context injection, call adaptation, tracing, replacement, removal, and changes to hook behavior through wrappers or delegation.
- Present the location, current behavior, necessity, alternatives that leave the hooks unchanged, proposed diff, impact on Agent autonomy and error recovery, and regression plan. General feature or bug-fix approval does not authorize hook changes. Reuse approval for the same proposal and scope. Seek renewed approval if the scope or behavior changes. Read-only investigation and independent work that leaves the hooks unchanged may proceed while approval is pending.
- **Express deterministic parameter constraints the model can know in advance as accurately and completely as possible in the tool's Parameters Schema.** Use the same schema for the model and execution. Prefer the framework's existing validation mechanism. Avoid repeating checks in middleware hooks, tool functions or domain services for constraints already enforced on the same arguments.
- Distinguish validation of the schema definition from validation of actual call arguments. Limit additional runtime checks to necessary constraints that the schema cannot express, depend on live state or have yet to be enforced at a trusted execution boundary. Avoid adding middleware hooks solely for parameter validation.
- **Avoid Exceptions for Control Flow.** Represent expected states such as no project, pending confirmation or work not yet started explicitly in runtime context and read results. Return a stable status and applicable next action without side effects. Keep authorization failures, inconsistent bindings and infrastructure errors visible. Test both the empty state and a genuine failure.
- By default, provide the Agent model with sufficient, accurate and bounded context so the Agent loop can decide whether to continue calling tools, correct a call, request human assistance, or finish and reply. Improve tool descriptions, observations and error results before adding flow interception that replaces model judgment.
- Minimize restrictions, checks and business branches in `wrapModelCall` and `wrapToolCall`. Prefer these hooks for context injection, call adaptation and tracing. Avoid hard-coded tool sequences, site-specific decisions or retry policies, and do not terminate the Agent loop by throwing on a tool error it can handle.
- Return recoverable tool errors to the model as structured tool results. Preserve the original cause, whether the operation was applied or its outcome is unknown, available evidence and possible next steps. The model may use this information to resolve the issue or explain the cause and unfinished work; never replace the original error with a generic failure message.
- Distinguish blocking an operation, waiting for human confirmation and ending the entire Agent execution. Blocking a tool operation must not automatically prevent the model from explaining the situation using existing context. Handle explicit user cancellation and infrastructure failures that prevent further execution through the execution lifecycle.
- Enforce authorization, input validation, concurrency ownership and protection against duplicate side effects at tool execution or the owning domain service boundary whenever possible. These constraints must not depend solely on prompts or be removable by the model. Prohibit automatic replay when the outcome is uncertain, while preserving the model's ability to explain the situation and request verification. When interception in a call hook is necessary, provide a concrete execution-control reason and verify that normal explanation and completion remain possible.

## Backend (NestJS)

- New code must import `RequestContext` from `@xpert-ai/plugin-sdk`, never `@xpert-ai/server-core`. The pre-commit check reads staged changes and rejects new legacy imports without requiring an unrelated migration of existing code.
- Patterns: entities in `packages/server-ai/src/**`, services extend `TenantOrganizationAwareCrudService` or base classes, controllers extend `CrudController` when possible.
- Register modules in `packages/server-ai/src/index.ts` and wire into `app.module.ts` as needed.
- Keep TypeORM entities aligned with contract interfaces in `packages/contracts`.
- TypeORM entity columns must not rely on decorator metadata for unsafe property types. If an `@Column` property uses a union, literal union, imported type alias, enum-like type reference, object/interface shape, array, `Record`, `unknown`, or `any`, the decorator must explicitly declare `type`. Use `type: 'varchar'` for string unions, `type: 'int'` for numeric unions, and `type: 'json'` or `type: 'jsonb'` for structured data.
- Ensure clearer boundaries of responsibilities.

### Environment variables and configuration

- Manage environment variables in `@xpert-ai/server-config` (`packages/config`): read and normalize them at the configuration/bootstrap boundary and map them to typed configuration fields. Backend business services and helpers must use `import { getConfig } from '@xpert-ai/server-config'` and read those fields; do not read or write `process.env` or load `.env` files directly in business code.
- Add new settings to `IPluginConfig` or its nested interfaces and wire their environment mapping in the shared configuration loader. Keep development and production behavior consistent with their existing configuration sources; do not maintain a second environment parser in a consumer.
- Derive storage subdirectories from the existing `getConfig().assetOptions.dataPath`, rather than duplicating `/var/lib/xpert/data` or adding unnecessary deployment variables. Read effective configuration when the operation runs so bootstrap overrides through `setConfig()` are respected.
- Business tests should mock `getConfig()` or use `setConfig()` with configuration restored afterward. Restrict environment mutation to configuration-boundary tests and test-runner setup; verify environment-to-config mapping separately from business behavior.

### Subfeature organization

- A cohesive subfeature with its own Controller and Service belongs in a dedicated subdirectory under its owning feature, such as `xpert/assistant-appearance/`. Keep its schemas, DTOs, helpers and tests together instead of adding them to the parent directory.
- Directory boundaries do not require a NestJS Module. Register small subfeatures in the owning Module; introduce a submodule when it provides a meaningful dependency, provider or export boundary.

### Dependency injection and service boundaries

- Declare ordinary service dependencies through constructor injection and explicit module `imports`/`exports`. Do not use generic `ModuleRef.get(..., { strict: false })` helpers or string-based service lookup to hide static dependencies; missing providers should fail during module initialization.
- For shared operations across domains within the platform server container, prefer an existing typed CQRS entry point or define a focused Command/Query and Handler in the owning domain. Follow the Shared CQRS operations guidance below; keep authorization policy with the capability that owns it.
- Controllers and business callers must invoke concrete business methods. Do not expose public `service<T>()`, `resources()` or similar getters that return underlying service instances and turn a business service into a general-purpose service locator.
- Resolve circular dependencies by reviewing module boundaries, extracting cohesive shared capabilities, or moving operations to their owning domain. Do not use `strict: false` to conceal a dependency cycle. Verify module wiring with dependency-injection tests when changing these boundaries.

### Background execution identity

- Restore ordinary background actors with `ResolveExecutionIdentityCommand` from trusted persisted tenant / organization / user references, then enter `runWithExecutionIdentity`. Resolve again on each retry or scheduled run; never reuse an ORM user snapshot or fall back to ambient request identity.
- Share the credential-free user projection with HTTP authentication. Missing role permissions are an incomplete identity, while an explicitly loaded empty list means no grants. Keep permission checks synchronous; do not add database access or global eager relations to hide missing projections.
- Preserve Assistant, delegated credential and service-operation audiences in their dedicated adapters. Ordinary identity restoration does not grant resource access or replace credential expiry and domain policy checks. Do not mint or cast resolved identities in business code.
- Low-level context construction is inventoried in `tools/scripts/execution-identity-adapters.json`. New adapters require an explicit reason and boundary tests. Run `corepack pnpm check:execution-identities` and `corepack pnpm test:execution-identities`; the pre-commit check reads the staged index.
- Separate trusted task failure bookkeeping from business authorization. Scope terminal writes by persisted tenant, organization, resource, task token and revision; a stale worker must never reset a newer task or bypass authorization to change business data.

### Plugin SDK to platform runtime boundary

- Decide whether to expose a Runtime Capability by its consumers: use it for APIs consumed by external plugins. Platform-internal services and factories use NestJS constructor injection and explicit module `imports`/`exports`; do not register them as Capabilities or export them from the plugin SDK merely to decouple internal modules or reuse functionality.
- Default to not adding SDK `Capability` APIs. Introduce one only for a concrete external plugin requirement that existing public APIs or typed execution/View context cannot satisfy; identify the consumer and the missing operation. Reuse existing interfaces and context fields first. Do not add Capability APIs, factory interfaces or registry entries merely for architectural symmetry, abstraction or hypothetical future consumers.
- Do not expose or invoke platform functionality across the SDK/plugin boundary through CQRS Command/Query classes or plugin-side CommandBus/QueryBus dispatch. The host and a plugin can load separate copies of the SDK or `@nestjs/cqrs`; identical class names do not guarantee the same constructor, handler metadata or bus instance.
- For plugin-facing APIs, expose typed Runtime Capability interfaces keyed by stable string IDs, resolve them through the host-provided capability registry, and invoke the provided API methods directly. Do not use class identity or `instanceof` for cross-package capability lookup.
- For identity-scoped APIs, a platform-internal NestJS service or factory captures trusted execution/View scope and supplies the bound Runtime capability to the plugin. Scope binding alone does not justify a separate Factory Capability; keep host-only factories internal. Plugin operations must not let tool input override the API's bound tenant, organization, owner or Assistant identity. A capability still enforces its own authorization; resolving installation metadata alone is not an access grant.
- CQRS remains permitted behind the capability implementation for platform-internal calls using the platform's own module/container. Keep those Command/Query contracts and dispatch inside the host; do not export them from the SDK as a plugin-to-platform bridge. Test cross-copy capability resolution and per-invocation identity isolation when changing this boundary.

### Shared CQRS operations

- Within the platform server container, when a reusable capability has one cohesive entry point, prefer a typed CQRS operation over requiring consumers to import its module and inject its service. Consumers dispatch commands through `CommandBus` and queries through `QueryBus`.
- Keep business logic specific to a single command or query in its handler. Avoid handlers that only forward calls to a service method with no other callers. Extract logic into a service or helper when multiple operations share it or it enforces a common domain invariant.
- Keep each command or query in its own `commands/<operation>.command.ts` or `queries/<operation>.query.ts` under its owning feature. Place the matching handler in that directory's `handlers/<operation>.handler.ts`.
- Export operation classes and their public contract types from `commands/index.ts` or `queries/index.ts`. Callers import from the explicit `commands/index` or `queries/index` path so moving an implementation only requires updating that entry point.
- Export a `CommandHandlers` array from `commands/handlers/index.ts` and a `QueryHandlers` array from `queries/handlers/index.ts`. When a subfeature shares its parent's module, include its array in the parent's corresponding array. Register each handler exactly once by spreading the arrays into the owning module's `providers`.
- Keep reusable policy decisions, including role-specific exceptions, inside the owning capability. Business callers supply trusted scope, handle the result using their domain errors, and retain their action and resource authorization checks.
- Give each command and query brief conceptual JSDoc covering its purpose, when to use it, and the scope or authority it requires. Keep inputs and results in the types and implementation constraints in the handler.
- Keep single-operation usage guidance in its JSDoc and general design principles in this guide. Add a separate feature document only when it provides material beyond those two sources.

### ChatKit API boundary

- Put ChatKit business endpoints in `AIModule` under `/api/ai`, with shared authentication and explicit Assistant/conversation scope guards. Keep controllers thin and resource authorization in reusable business services; do not open management controllers to client secrets for ChatKit. Cookie-bound or short-lived authorized content URLs may remain separate.

### Authoring workspace versus Assistant file workspace

- `XpertWorkspace` (`xpert_workspace`, `xpert.workspaceId`) is the authoring resource container for Assistants, skills and connectors. Its `canRead/canRun/canWrite/canManage` capabilities are not Assistant file permissions.
- An Assistant file workspace is runtime data in a Volume, mapped into a sandbox filesystem. For non-Project files, resolve it using `resolveXpertDataVolumeScope`: `shared` uses tenant + Assistant identity; `user` additionally binds the authenticated user. Never substitute the Assistant creator or accept file ownership/catalog/root overrides from a client.
- Runtime file entry points must authorize the exact published Assistant through `ResolveAssistantFileAccessCommand` / `AssistantFilesService.forRuntime()`. Do not use `XpertService.findOne()`, `XpertWorkspaceService.canAccess()`, or workspace-level `canRun` as the file ACL. UserGroup access must work without authoring workspace membership.
- Shared Assistant files are explicitly collaborative: authorized users may read, upload, modify and delete. User-isolated files permit the same operations only in the current user's volume. File access never grants authoring workspace membership or editing rights.
- Studio uses `AssistantFilesService.forAuthoring()` and retains explicit authoring checks, including drafts. Choose the entry in trusted server code; never accept an authoring mode from HTTP data or fall back to authoring after runtime denial.
- Preserve credential audiences and revalidate current user access for standalone file browsing, including delegated USER_XPERT sessions. Project file access retains Project membership and Assistant binding; a Project-delegated session alone must not unlock the Assistant's non-Project volume.
- Keep filesystem containment and symlink protection in Volume APIs. Test real authorization services together with file operations for group-only access, revocation, cross-Assistant denial, user isolation and Studio draft access; mocks that always allow `findOne()` or `canAccess()` cannot cover this boundary.
- Conversation file APIs must distinguish parsed attachments (`/ai/conversations/:id/files`, FileAssets) from runtime directories (`/ai/conversations/:id/workspace/*`, Volumes). Never register both controllers for the same method and URL; keep SDK Workbench routes aligned and test both controllers together.

### Request validation

- For new schema-driven APIs, especially ModelExecution and inputs reused by HTTP, jobs or persistence, prefer Zod schemas with the shared `ZodValidationPipe` from `@xpert-ai/server-core`. Keep established DTO class + `ValidationPipe` modules consistent; do not migrate unrelated endpoints only for style.
- Put schemas in focused `*.schema.ts` modules and derive parsed parameter types with `z.output<typeof schema>`. Define coercion, defaults, unknown-key handling and cross-field constraints in that schema. Do not maintain a second decorated DTO validation rule set for the same input.
- Bind the pipe at the parameter boundary (`@Query(...)`, `@Body(...)`) so controllers receive validated, transformed values. A TypeScript interface or type annotation alone does not validate HTTP data.
- Keep the shared pipe independent of business modules and providers. Supply an exception factory to preserve domain error codes, i18next messages and metrics; do not return or log raw request values in validation errors.
- Validate once per trust boundary. Internal business methods accept concrete parsed types; validate external job payloads and persisted JSON when they enter the process, reusing the same schema. Avoid reparsing already validated parameters at every layer.
- Schemas validate payload shape, not authorization. Resolve tenant, organization, actor and billing scope from trusted context, and keep access checks in the authorization/business layer.
- Add HTTP route tests for pipe wiring, conversion/defaults, invalid and extra fields, and unchanged error responses. Direct calls to controller methods bypass NestJS pipes and cannot prove request validation works.

### Agent tool change summaries

- Declare `changeSummary` in new or updated first-party Agent tool schemas:
  a concise operation summary supplied by the Agent in the user's language.
- Preserve existing contracts with an optional field where needed; never inject
  it into tools whose schemas do not support it.
- The server resolves `title` from the configured title, allowed `changeSummary`,
  then tool name, respecting public presentation policies. ChatKit consumes
  display fields and does not parse tool inputs for titles.

### Backend I18n

- New server-side runtime messages and errors must use `i18next`, not `nestjs-i18n` service injection.
- Import `t` from `i18next` and call namespace-qualified keys such as `t('server-ai:Error.SomeKey', { defaultValue })`; request language is supplied by the existing i18next bootstrap through `RequestContext`.
- Add `server-ai` namespace resources to `packages/server-ai/src/i18n/en.json`, `packages/server-ai/src/i18n/en-US.json`, and `packages/server-ai/src/i18n/zh-Hans.json`. Do not add new business error keys only to the nested `en/**` or `zh/**` `nestjs-i18n` resource files.

## Frontend (Angular)

- Generate browser UUIDs with `createSecureUuid` from `@xpert-ai/plugin-sdk/browser`, including remote-view request IDs. Do not call the secure-context-only `crypto.randomUUID()` or fall back to `Math.random()`/timestamps; iframe ancestors may make an otherwise HTTPS page a non-secure context.
- Services live in `apps/cloud/src/app/@core/services`; export them via the barrel.
- New settings pages belong under `apps/cloud/src/app/features/setting/**`, use standalone components and lazy routing files exporting `routes`.
- RxJS: use `forkJoin` only with finite observables. Many repo services are wrapped by org/store streams (`selectOrganizationId`, `BehaviorSubject`, refresh streams) and may emit without completing; when combining them with `forkJoin`, always convert them to one-shot requests first with `take(1)`/`firstValueFrom`, otherwise loading states can hang forever. Use `combineLatest` instead when live updates are intended.
- Styling: prefer Tailwind utility classes directly in templates; only keep component CSS for cases that cannot be expressed cleanly inline. Do not add any new SCSS stylesheets.
- Use translate for text in html.
- Support light/dark modes via Tailwind CSS classes, No hard-coded color classes or color literals introduced.
- Prefer using JavaScript's async/await functionality over RxJS.
- Prefer using the inject() function over constructor parameter injection.
- Golden rule: use Angular CDK `Clipboard` for copy actions, especially after asynchronous work; do not rely on `navigator.clipboard` retaining user activation, and verify that the first click copies successfully.

### Remote component i18n

- Remote React components must keep user-facing text in their colocated locale resources, such as `src/locales/en.json` and `src/locales/zh-Hans.json`, and read it through a typed provider or hook.
- Do not embed bilingual fallback pairs, localized text maps, or user-facing strings in component code. Pass dynamic values through translation parameters so sentence structure stays in the locale resource.
- Keep machine keys, protocol values and server-provided localized labels separate from UI translations. Add matching keys to every supported locale when text changes.

### Class Binding Rule

- For binary states (true/false), use inline `[class]` expressions to keep the template minimal.
- For multi-state conditions (more than two variants), use `[ngClass]` with a state-to-class mapping.
- Avoid stacking multiple `[class.xxx]` bindings for the same condition.

Rationale: keep simple cases concise, and complex cases structured and maintainable.

### UI Layout and Spacing

- Horizontal text controls generally use less vertical than horizontal padding; square controls and content containers follow their own geometry.
- Use the Tailwind spacing scale for padding and gaps, align related content edges, and avoid redundant padding or mixed fixed-pixel spacing.
- Reuse shared size/density variants. Keep equivalent controls consistent in height, typography, icon slots, and state colors.
- Let long content and narrow layouts wrap naturally; preserve readable text and touch targets instead of forcing fixed heights.

Component standards: `docs/en/guides/ui-token-guidance.mdx` and `docs/zh-Hans/guides/ui-token-guidance.mdx`. Keep both versions aligned.

### Dialog Styling

- Golden rule: Angular CDK Dialogs use `backdropClass: 'backdrop-blur-xs-black'` and `panelClass: 'xp-overlay-pane-dialog'`; introduce another semantic panel class only for a genuinely different treatment.
- Dialog component roots own content sizing and layout only. Do not repeat the panel's clipping, radius, background, foreground, border/ring, outline, or shadow utilities at call sites or on the component root.
- New and migrated Dialogs opt into `xpDialogLayout="standard|wide"` and compose `xpDialogHeader`, `xpDialogHeading`, `xpDialogDescription`, `xpDialogBody` and `xpDialogFooter`. These shared regions own typography, spacing, scrolling and the muted footer surface; business templates own content and layout only. Use `xpDialogCloseButton` for the corner button's placement; retain its explicit close behavior. Do not confuse it with the existing `xpDialogClose` result/close directive.
- Apply the general UI layout and spacing principles to Dialog footer bars: use `px-4 py-2.5` by default, align horizontal padding with the header/body, and use the shared spacing scale for header/body padding and gaps. Keep footer geometry in shared styles, including React `DialogFooter` / `AlertDialogFooter`, without business-template padding overrides. Narrow/wrapped footers retain `py-2.5` and grow with their content while preserving action heights and touch targets.
- Dialog actions inherit geometry from the nearest Header / Footer or explicit `xpDialogActionGroup="header|inline|footer"`. Normal groups are 36px; `xpDialogPurpose="workflow"` makes the whole footer group 40px. A footer alone does not imply larger buttons. Coarse-pointer actions and single-line fields are at least 44px. Keep geometry in `dialog-action.variants.ts` and `dialog-frame.variants.ts`; do not set action size variants, height/min-height, padding or minimum widths in business templates. Buttons declare visual intent (`zType`), behavior/state and icon shape (`zSize="icon"`). Use natural text width and equal heights within each group; distinguish priority through color. Keep loading labels/icons mounted so the shared loading indicator does not change width.
- Within an opted-in Dialog, single-line `z-input`, select triggers and normal actions share 36px / 14px sizing. Textareas and multi-selects retain content-driven height; dropdown options and body tools are not action groups. Do not mark the entire Dialog as an action group. Verify computed dimensions of adjacent fields and buttons, loading states, long translations and narrow screens together. The 14px Cloud root must not silently shrink Dialog typography or targets; preserve scoped tokens instead of changing the global root.
- Dialog actions use an 8px radius, 10px horizontal padding for text buttons and a 6px icon/text gap, defined once in the shared action variants. Projected content inherits the gap; icon-only actions keep their square target. Keep the application font stack and 14px / 500 action typography.

## Desktop (Electron + React) Dialog Rendering

- Golden rule: Desktop fullscreen Dialogs blur background content with `filter`, not overlay `backdrop-filter`, which caused flicker during foreground animation in native macOS Electron tests. Preserve live blur and card glass; centralize the policy in `apps/desktop/src/styles.css`.
- Keep Dialog portals outside the filtered root, blur lower dialogs when nested, and restore the background on close. Keep animated glass panels a stable size and prefer `transform`/`opacity`.
- Desktop marketplace cards use `filter` on a copy of their own cover for glass blur. Keep that image aligned with the full card throughout expansion; avoid `backdrop-filter` on the translated information panel so its glass effect stays independent of the fullscreen background blur. Preserve the theme-derived translucent gray gradient and rounded clipping.
- Verify hover, nesting, cleanup and focus in native Electron using one-variable comparisons. Browser previews alone cannot prove the fix; do not claim a specific GPU/Chromium defect without evidence.

## API Endpoints

- Server skill repositories: `POST /skill-repository` to register and `GET /skill-repository` to list. Indexes use `GET /skill-repository-indexes`; synchronization uses `POST /skill-repository-indexes/sync/:repositoryId`. These paths are relative to the shared API prefix.
- Match client services to these REST shapes; keep organization/tenant context via base services.

## Testing & Validation

- Run targeted tests when possible; otherwise state when not run.
- For Desktop source, shared-contract or renderer-test changes, run the isolated Desktop validation in `.deploy/desktop/README.md` before handing off a PR. Focused tests help diagnose a change but do not replace the complete Desktop test/typecheck/build entry point. Record the tested repository, commit and any uncommitted changes; another repository's test totals are not evidence for this checkout.
- PRs targeting `develop` or `main` must pass the standalone `Desktop validation` check on the final proposed merge. Source validation is independent of Changesets and installer publication; do not treat a skipped release build or a successful planning job as validation evidence.
- Validate forms with Angular `Validators`, show errors via Toastr and `getErrorMessage`.
- When Codex browser control fails before navigation, distinguish runtime reset, chat access rejection and executor network failure. Follow the proxy troubleshooting guide ([English](docs/en/guides/codex-browser-proxy-troubleshooting.mdx), [中文](docs/zh-Hans/guides/codex-browser-proxy-troubleshooting.mdx)); verify configuration, executor connectivity and browser control separately. A visible tab or healthy Xpert endpoint alone does not prove browser-control readiness.

### Assistant dependency compatibility

- Installation and publication preparation use exact dependency snapshots to detect concurrent source changes. Keep this check separate from the published Assistant's runtime availability check.
- Automatically recorded plugin versions and resource hashes are provenance, not compatibility requirements. Ordinary drift should recommend an update without stopping a run or rewriting the Assistant's graph, models, tools or resources. Do not infer breaking changes from version segments alone.
- Preserve explicit template version requirements, actual resource/provider availability and ownership, scoped authorization, and verification of immutable agent-plugin artifacts. Report the specific dependency and reason when execution must stop; do not describe every failure as a version mismatch.
- Plugin deployment, optional Assistant upgrades and fresh business acceptance are separate release facts. A compatible plugin update does not require republishing every Assistant, and API health alone does not establish business acceptance.

## UX Notes

- Golden rule: do not nest Cards to structure a section. Use a Title/divider plus Accordion, Tabs, or Carousel for grouping, and reserve Cards for leaf content.
- Favor a modern enterprise aesthetic: structured layouts, restrained visual accents, clear information hierarchy, and confident CTAs.
- Provide loading/empty states; support search/filter/sort when dealing with lists.

## No database backups by default in local development

- Local development and test environments in this workspace are not production environments. Do not back up the database by default when pulling code, starting or restarting services, or running normal database synchronization or migrations, unless the user explicitly requests it.
- Do not automatically perform full data exports, schema backups, database clones or snapshots, or make backups a prerequisite for local startup or upgrades.
- This rule does not authorize clearing, resetting or deleting existing business data. Preserve user data and follow normal migration procedures and access controls.

## Do not mistake missing organization context for insufficient permissions

- Successful login establishes a valid identity; it does not establish that subsequent requests use the correct organization. If a workspace endpoint returns `403`, or `/api/xpert-workspace/my?purpose=author` does not list the target workspace, check request scope first. Do not immediately conclude that the account lacks permission, the workspace does not exist or the credentials are invalid.
- Use `requireAuthentication` and `createRequestHeaders` from the platform's `tools/scripts/local-plugin-cli.mjs`. Obtain credentials from the configured login environment or Keychain; never read browser credentials, print tokens or bypass access controls.
- Organization references must come from trusted context in the current session or API results the current account is authorized to read. When context is unknown, read only the necessary fields from the organization list endpoint, then query editable workspaces within the corresponding organization scope to confirm access to the target. The current endpoint is `GET /api/organization?data=<URL-encoded JSON>`, for example `{ "select": ["id"], "take": 100 }`; follow the platform source if the endpoint changes, and handle pagination.
- Build organization-scoped headers with `createRequestHeaders({ scope: 'organization', orgId }, token, tenantId)`, including `organization-id`, `tenant-id` and `x-scope-level: organization`. Keep the same organization context when reading or modifying the workspace's Assistants, publishing templates and calling View APIs.
- Resolve missing context through read-only discovery before retrying access to the target. If access is still denied with the correct organization context, report the actual authorization restriction. Do not switch to an unrelated organization, change permissions or write directly to the database to bypass the denial.

## Select plugin installation scope and business access scope separately

- Plugin installation scope is determined by `xpert.plugin.level` in `package.json`. Install `system` plugins at tenant scope in the Default tenant as required by the platform; do not switch to organization scope because the business workspace belongs to an organization.
- A single release may deploy the plugin at tenant scope and then update the organization's Assistant or workspace at organization scope. Construct headers separately for each scope; do not reuse headers from the wrong scope.
- Retain verified organization-to-workspace mappings during the current task rather than guessing them again on every call. Store machine-specific scope identifiers only in protected local run receipts, never in source code, reusable templates, AGENTS.md or chat output.
- Record release acceptance separately for authentication, organization and workspace access, plugin registration, actual plugin loading, Assistant publication and business execution results. A successful plugin refresh or loaded template does not mean the installed Assistant has been updated and published.

## Legacy data policy

- Do not add compatibility normalization, fallback branches, or silent coercion for Legacy data in contracts or runtime logic.
- When Legacy data is encountered, reject it clearly and tell the user to migrate it to the current schema or retire/discard the obsolete record.
- Keep the current contract strict; do not preserve Legacy behavior just to make old records pass validation.
