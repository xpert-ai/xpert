# Cut workflows and MCP access

Cut uses the same editing services for native Assistant invocations and a published MCP endpoint. Install the Cut provider in the target organization and select the operations clients need. The Cut project ID identifies the editing project. The host resolves Assistant identity and file storage separately.

## Choose a client

- In the Workbench, bind the Assistant to `cut-agent-skill` for basic operations and authorization, plus the speech editing, caption, verification and export Skills. Open the target project before editing.
- For a standalone client, connect to the [MCP publication](../en/guides/mcp-publication.mdx). The four task Prompts package the base instructions with the relevant workflow. A portable plugin bundles the shared Skills and points to the remote service. The server runtime stays on the host.
- For personal files on a standalone publication, configure `{"runtime":{"files":{"type":"user"}}}`. The host resolves the authenticated user's files and checks access again for queued work. A missing runtime configuration does not select a personal volume. Standalone transcription uses Sandbox Whisper small. Omit `runtime.transcription` for this configuration.

## Discover and execute an operation

Native middleware exposes four base queries, `cut_discover_tools` and `cut_execute_tool`. Ask discovery for the smallest set of profiles needed. Use `detail-reads` to inspect project, clip, media, analysis, segment, proposal or caption state. Then pass the selected `profile`, `operation` and `arguments` to the executor.

Cut checks membership in the profile, resolves project context and validates the operation's input schema. The underlying service checks revisions and permissions. Inspect the actual operation name and outer call ID when diagnosing a failure. Discovery does not authorize a proposal or approve an export.

Discovery has no persistent active profile. After a resume or history compression, rediscover the relevant operations, read current revisions and check existing jobs before retrying an edit or export. A media job ID alone does not imply MCP Task support.

## Publication boundary

The native provider declares tools, resource templates and prompts through `@XpertToolProvider`, `@XpertTool`, `@XpertResourceTemplate` and `@XpertPrompt`. MCP clients receive the individually selected capabilities. The native generic executor stays internal. Check the published catalog and task support on the target server before testing an external client.

The [standalone runtime checks](../plans/2026-09-14-cut-mcp-batch1-acceptance.md) and [packaged workflow checks](../plans/2026-09-15-cut-mcp-batch2-acceptance.md) describe their original test environments and limits.
