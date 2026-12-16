# Execution Analytics / 组织执行分析

Built-in administrator-only plugin: Assistant aggregate intervals, expandable conversation/thread lanes, task details, a paginated list and read-only Assistant analytics. The shipped View uses shared **shadcn/ui + Tailwind v4** and Lucide icons; no private CSS classes. Preview assets and production assets are identical.

## Use

1. Build the platform and this system plugin (`corepack pnpm nx build execution-observability`). Default API bootstrap includes `@xpert-ai/plugin-execution-observability`.
2. As an organization administrator with edit access to Bosi or another Assistant, open **Assistant settings → Capabilities → Development → Execution overview / 执行总览**. Enable it, save to draft, review the full draft and publish. Use a visible primary Agent with tool calling and no structured output. The capability connects the required analysis middleware. Existing manual or template connections appear as required and remain independently managed. The **Execution administrator / 执行管理助手** template is also available for a separate Assistant.
3. Open **Execution Analytics / 组织执行分析** in the Assistant's Workbench or ask for analysis in a new conversation. The View requires the connected feature. Every read checks administrator access independently of Assistant configuration.
4. Choose a bounded range/workspace/status/source/record creator or Assistant. Parent rows always retain aggregate intervals; expand to reveal conversation/thread lanes. Click a bar to inspect details; drag the time ruler to narrow the range. The dialog can open a conversation belonging to the current Assistant through host reauthorization. Other Assistants show an explicit access-boundary hint; organization-wide execution visibility does not grant conversation-content access.
5. **Analyze period** asks the current Assistant to use the five read-only tools with the same filters and interval boundary. It does not send messages outside the application.

## Moving between Views

Cloud offers **Execution Analytics** in the full Activity center when an administrator has access to a published Assistant with this middleware and a visible timeline View. The current Assistant takes priority, followed by the most recently created eligible Assistant. An exact personal native execution can open its analysis detail directly. The header opens the organization timeline. If no eligible Assistant exists, an administrator who can initialize the App can open the uninitialized App’s details. The link never initializes an App or publishes an Assistant.

From the timeline, **Activity center** opens the signed-in user's Bosi. **Locate in my activity** checks the selected execution against the user's personal history and current activity. If it cannot be matched, the analysis dialog stays open. The host resolves both destinations and returns only navigation status. No conversation contents, project grants, or control privileges transfer between the two Views. The plugin name, provider, View key, App key and five tool names remain stable.

## App marketplace

The plugin contributes **Execution Analytics / 组织执行分析** as an organization-scoped App, linked to the existing `execution-administrator` template. Explore → Apps shows its localized presentation and packaged cover. App initialization asks for a primary model, creates a dedicated private workspace in the current organization, installs the template with its required analysis middleware, and publishes the Assistant. No knowledge base or external connection is needed. Existing manually created Assistants continue to work; adding App metadata does not initialize or migrate them.

`src/app-config.ts` is the single source of App configuration. The portable `.xpertai-plugin/plugin.json` declares the local cover so the host can safely resolve it. Both the manifest and `assets/branding/cover-v1.png` are included in build and npm package assets. The cover is an illustrative graphic, not a screenshot of production records; see [cover-generation.md](docs/cover-generation.md) for provenance.

## Data and access

No new tables, migrations, collectors, timers on the server, or credentials. Reads existing execution, conversation-thread, Assistant/workspace and membership usage ledger records. Every operation checks the current persisted administrator role, tenant, organization and active organization membership. Native ChatKit USER_XPERT sessions are accepted only for the same host Assistant and authenticated human; their persisted expiry, original Assistant grant, role and membership are rechecked on each operation. Public, enterprise, conversation and API-key credentials are rejected. Query schemas reject tenant/organization scope overrides; only the host binds scope. View, tools, detail links and usage all share these checks.

See [data-contract.md](docs/data-contract.md) for exact semantics and limits. Historical phase occupancy is unavailable in existing records: lifecycle overlap **must not be described as measured active concurrency**. Missing ends/costs remain unknown. The runtime never infers human approval or queuing from `interrupted`/`pending`.

## Development

Use the repository-declared Node/Corepack versions and local startup instructions. Build `contracts` and `plugin-sdk` before the plugin. The shared preview uses **synthetic** data:

```sh
corepack pnpm nx run execution-observability:generate-remote-components
corepack pnpm remote-view:preview --config packages/plugins/execution-observability/remote-components/timeline/preview.config.mjs --port 4419
corepack pnpm nx run execution-observability:check-remote-components
corepack pnpm nx test execution-observability --runInBand
```

The preview does not establish platform authentication, plugin activation or model execution. Full API/Workbench acceptance is a separate verification step.

See [validation.md](docs/validation.md) for the test results, View acceptance evidence and real shared-DB integration evidence.
