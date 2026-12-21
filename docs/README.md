# Documentation development

This directory contains the Mintlify site. With the `mint` CLI available on `PATH`, start the preview from the repository root:

```sh
corepack pnpm start:docs
```

For development-client connection failures during Xpert acceptance, use the Codex browser and executor proxy guide in [English](./en/guides/codex-browser-proxy-troubleshooting.mdx) or [中文](./zh-Hans/guides/codex-browser-proxy-troubleshooting.mdx). Keep both versions aligned; personal configuration and local acceptance logs remain outside the guide.

## Language navigation

Configure languages centrally in `docs.json` under `navigation.languages`. Keep each directory and URL prefix identical to its language identifier, including case: `en` and `zh-Hans`.

Translated pages must have the same relative route and appear in their respective language's navigation. For example:

```text
en/architecture/file-lifecycle-data-flow.md
zh-Hans/architecture/file-lifecycle-data-flow.md
```

Mintlify matches these routes when switching languages. The lowercase prefix `zh-hans` is not recognized by its language-path matcher and causes a fallback to the language entry page. No per-page language-link fields or generation scripts are needed. If a translation is absent from the target language's navigation, Mintlify falls back to that language's entry page.

Set a localized `title` in each page's YAML frontmatter. Mintlify uses it for the page heading and sidebar label; without it, the label is derived from the filename. Keep route filenames stable across languages.

When `title` is present, do not repeat it as an opening `#` heading in the body. Start with introductory text and use `##` for sections.

## Last modified dates

`metadata.timestamp: true` in `docs.json` enables Mintlify's last-modified date across all pages. For Git-backed projects, the date comes from the last commit that modified the page's source file. This is the last maintenance date, not the original writing date.

No per-page date is required. For imported content whose Git history does not reflect its actual update date, use a quoted `lastUpdatedDate: "YYYY-MM-DD"` frontmatter value. Mintlify prefers this explicit value, then the Git commit date, then the latest deployment timestamp. Use `timestamp: false` only on pages that should hide the date. See [Mintlify's timestamp documentation](https://www.mintlify.com/docs/organize/pages#last-modified-timestamp).

Local `mint dev` preview may not provide Git or deployment dates. In that case, enabling timestamps will not display a date until one is available. A temporary page with `lastUpdatedDate` can verify the rendering; remove the fixture afterward and verify automatic dates on the deployed site.

## 中文维护说明

语言统一配置在 `docs.json` 的 `navigation.languages` 中。目录名和 URL 前缀必须与语言标识大小写一致，使用 `en` 和 `zh-Hans`。

中英文文档保持相同的相对路径，并分别加入对应语言的导航，Mintlify 即可在切换语言时保留当前文档。不要使用全小写的中文目录名，也不需要逐页添加语言链接字段或运行生成脚本。目标语言导航中没有对应译文时，会回退到该语言的入口页。

中文文档的 YAML frontmatter 必须提供中文 `title`，用于页面标题和侧栏名称；缺少时 Mintlify 会从英文文件名生成名称。翻译标题时保持文件名和 URL 不变。

设置 `title` 后，正文开头不再重复书写同名的 `#` 一级标题；直接写引言，章节从 `##` 二级标题开始。

`docs.json` 中的 `metadata.timestamp: true` 全局开启最后更新日期，默认使用文档源文件最近一次 Git 提交的时间，表示最近维护时间，不是首次撰写日期，无需逐页填写。导入文档的 Git 历史与实际更新时间不符时，可以用带引号的 `lastUpdatedDate: "YYYY-MM-DD"` 覆盖。日期取值顺序为：该字段、Git 提交日期、最近部署时间。个别页面需要隐藏日期时使用 `timestamp: false`。

本地 `mint dev` 预览可能不提供 Git 或部署日期，此时即使开启配置也不会显示日期。可以用带 `lastUpdatedDate` 的临时页面验证渲染，验证后删除临时页面；自动日期仍需在部署站点确认。

## Dynamic sub-agents and ChatKit Workbench

See [English](./en/guides/dynamic-subagents.mdx) and [中文](./zh-Hans/guides/dynamic-subagents.mdx)
for delegation, conversation history, tool limits, background results and run details.

## Workspace MCP services

See [Workspace MCP services and assistant tools](./en/guides/workspace-mcp.mdx)
and [工作空间 MCP 接入与助手工具](./zh-Hans/guides/workspace-mcp.mdx)
for setup, personal authorization, tool bindings, discovery in chat, and tool upgrades.

## Tool-call timeline

Maintain activity grouping, call titles, bounded previews, full-detail access, authorization,
and compatibility in [English](./en/guides/tool-call-timeline.mdx) and
[中文](./zh-Hans/guides/tool-call-timeline.mdx).

## Collaborative artifacts

The feature guides describe supported behavior and operational boundaries. Keep the English and Chinese routes aligned; do not add execution logs or local acceptance records to these pages.

| Topic                                         | English                                                                       | 中文                                                                            |
| --------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Shared resources, Canvas and conversion       | [Collaborative artifacts](./en/guides/collaborative-artifacts/overview.mdx)   | [协作成果与白板](./zh-Hans/guides/collaborative-artifacts/overview.mdx)         |
| Workbook edits, drafts, history and formats   | [Sheets collaboration](./en/guides/collaborative-artifacts/sheets.mdx)        | [Sheets 协作](./zh-Hans/guides/collaborative-artifacts/sheets.mdx)              |
| Certification, delegation, evidence and media | [Trusted data](./en/guides/collaborative-artifacts/trusted-data.mdx)          | [可信数据与成果转换](./zh-Hans/guides/collaborative-artifacts/trusted-data.mdx) |
| Migrations, backups and recovery              | [Deployment and recovery](./en/guides/collaborative-artifacts/operations.mdx) | [部署与恢复](./zh-Hans/guides/collaborative-artifacts/operations.mdx)           |

## Artifacts Dashboard functional documentation

Current behavior is documented under `en/guides/artifacts-dashboard/` and
`zh-Hans/guides/artifacts-dashboard/`, with matching routes in both language menus.
Read these as feature documentation rather than a delivery plan:

| Page                       | Maintained content                                                        |
| -------------------------- | ------------------------------------------------------------------------- |
| `project-integration`      | Project type, ChatKit scope synchronization, picker and draft permissions |
| `overview`                 | User workflow, implemented capabilities and platform/plugin ownership     |
| `data-and-rendering`       | Dataset/Binding, source providers, rendering and isolation                |
| `lifecycle-and-sharing`    | Save evidence, drafts, publication, cards and team viewing                |
| `configuration-and-limits` | Assistant/runtime setup, limits and verification scope                    |

Keep historical plans and acceptance reports as dated evidence. Do not copy commit
batches, local machine context or future proposals into the current feature pages.
The separate product-docs repository maintains task-oriented instructions under
`{language}/ai/live-dashboard/`, in the standalone AI → Live Dashboard (实时看板)
section, and maintains its navigation order configuration.

## Skill Engineering functional documentation

Maintain matching `en/guides/skill-engineering/` and `zh-Hans/guides/skill-engineering/` routes:

- [User workflow](./en/guides/skill-engineering/overview.mdx) / [使用流程](./zh-Hans/guides/skill-engineering/overview.mdx): Assistant setup, feedback, maintenance, delivery, adoption and confirmation.
- [Configuration and extension](./en/guides/skill-engineering/configuration-and-extension.mdx) / [配置与扩展](./zh-Hans/guides/skill-engineering/configuration-and-extension.mdx): runtime packages, GitHub/Gitea source providers, template portability and authorization boundaries.
- [Acceptance and operations](./en/guides/skill-engineering/acceptance.mdx) / [验收与运维](./zh-Hans/guides/skill-engineering/acceptance.mdx): synthetic scenarios, deployment checks and evidence requirements.

These pages consolidate the implemented behavior from the skill scenario and Git provider plans. Keep local plans, prototype screenshots and dated acceptance evidence separate. First-time adoption, runtime availability and business verification remain explicit; documentation conversion does not establish deployment acceptance or implement deferred rollout policies.

## Project Pipeline functional documentation

Maintain implemented pipeline behavior in `en/guides/project-pipelines/` and
`zh-Hans/guides/project-pipelines/`, with matching navigation routes:

- `overview`: concepts, shared views, execution ownership, history, and analytics.
- [Project setup](./en/guides/project-pipelines/setup.mdx) / [按 SOP 创建项目与分配助手](./zh-Hans/guides/project-pipelines/setup.mdx) covers creation, role selection, configuration receipts and existing projects.
- `architecture`: data model, atomic projection, coordination, and plugin boundaries.
- `events-and-delivery`: lifecycle semantics, original-conversation return, independent account notifications, and committed output presentation.
- `operations`: authorization, recovery, compatibility, and verification limits.

Lifecycle delivery implementation notes have been consolidated into these bilingual feature pages.
Maintain implemented behavior here rather than a duplicate development or completed-plan document.

Keep unresolved plans and dated review/acceptance evidence under `plans/project-pipeline/`; see its README for
current-document links. Documentation conversion does not close pending release or
business acceptance gates. The separate product-docs repository maintains user
instructions at `{language}/ai/projects/pipelines/` under Projects & Tasks.

## User groups and business area access

Current behavior, setup, role boundaries, revocation and DataXpert migration are documented in
[English](./en/guides/business-area-access.mdx) and
[中文](./zh-Hans/guides/business-area-access.mdx), with matching navigation routes.
The completed implementation plan has been replaced by these feature guides.
The 2026-11-04 reacceptance report is outside this documentation tree. Check the target
environment separately for package publication and production rollout.

## Identity, Assistant tools and platform operations

| Topic                      | English                                                                 | 简体中文                                                                |
| -------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| API identity and scope     | [Identity and scope](./en/architecture/api-identity-and-scope.mdx)      | [调用身份与请求范围](./zh-Hans/architecture/api-identity-and-scope.mdx) |
| Assistant profiles         | [Profiles](./en/guides/assistant-profile.mdx)                           | [助手资料](./zh-Hans/guides/assistant-profile.mdx)                      |
| Assistant activity         | [Activity center](./en/guides/assistant-activity-center.mdx)            | [运行中心](./zh-Hans/guides/assistant-activity-center.mdx)              |
| Delegation and coding runs | [Agent invocation](./en/guides/agent-invocation.mdx)                    | [委派任务与查看编程执行](./zh-Hans/guides/agent-invocation.mdx)         |
| Follow-up messages         | [Queue and steer](./en/guides/follow-up-architecture.mdx)               | [后续跟进](./zh-Hans/guides/follow-up-architecture.mdx)                 |
| Studio history             | [Checkpoints](./en/guides/studio-checkpoints.mdx)                       | [检查点与重跑](./zh-Hans/guides/studio-checkpoints.mdx)                 |
| File access                | [Volumes and workspaces](./en/guides/volume-workspace-architecture.mdx) | [文件工作区](./zh-Hans/guides/volume-workspace-architecture.mdx)        |
| Skills                     | [Create and share Skills](./en/guides/workspace-skill-creator.mdx)      | [创建与共享技能](./zh-Hans/guides/workspace-skill-creator.mdx)          |
| Plugin resources           | [Installation](./en/guides/plugin.mdx)                                  | [插件安装](./zh-Hans/guides/plugin.mdx)                                 |
| Plugin project access      | [Caller scope](./en/guides/caller-scoped-runtime.mdx)                   | [插件项目访问](./zh-Hans/guides/caller-scoped-runtime.mdx)              |
| MCP                        | [Publication and connections](./en/guides/mcp-publication.mdx)          | [发布与接入](./zh-Hans/guides/mcp-publication.mdx)                      |
| Agent evolution            | [Evaluation and release](./en/architecture/agent-evolution.mdx)         | [评估与发布](./zh-Hans/architecture/agent-evolution.mdx)                |
| Knowledge graphs           | [GraphRAG](./en/guides/graphrag.mdx)                                    | [图谱检索](./zh-Hans/guides/graphrag.mdx)                               |
| Distribution               | [Releases](./en/guides/release.mdx)                                     | [镜像与包发布](./zh-Hans/guides/release.mdx)                            |

For repository-specific guidance, see [Cloud development](./development/cloud-angular.md),
[Cut workflows](./agent-plugins/cut.md) and [model usage and billing](./model-billing.md).
[Open items and verification records](./plans/README.md) track work outside the documented functionality.

## Database operations

[Database synchronization and SQL migrations](./development/database-migrations.md)
explains how the deployment task synchronizes ordinary tables through TypeORM and
excludes tables declared in `managedTables` for explicit SQL migrations. For older
installations see [repairing unread indexes](./operations/unread-xperts-read-state-index-fix.md).

## App Platform managed applications

Maintain the implemented behavior in matching language routes:

| Page                                                                               | English                                                   | 简体中文                                                          |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------- |
| Accounts, provisioning, permissions, billing, storage, deployment and verification | [Managed applications](./en/guides/managed-apps.mdx)      | [受管应用交付与使用](./zh-Hans/guides/managed-apps.mdx)           |
| Roles, default grants, feature combinations and authorization boundaries           | [Roles and permissions](./en/guides/role-permissions.mdx) | [角色、权限与功能对照清单](./zh-Hans/guides/role-permissions.mdx) |

The completed Bid launch plan is consolidated into these feature pages. Historical
business evidence is retained with its date and scope; it does not establish that
later code has repeated the entire deployment acceptance. The website retains its
native layout and controls feature visibility through enabled role permissions.

Unimplemented Assistant/View navigation upgrades remain proposals:
[English](./en/proposals/assistant-view-navigation-performance.mdx) /
[简体中文](./zh-Hans/proposals/assistant-view-navigation-performance.mdx).
The proposal separates existing behavior from future read sharing, View context,
resource delivery and editor work. Promote accepted stages into the relevant
feature pages when implementation and verification establish their behavior.

## Runtime Control architecture

Maintain the overall design in [中文架构与实施计划](./zh-Hans/architecture/runtime-control.md)
and [English architecture and implementation plan](./en/architecture/runtime-control.md).
These pages cover plugin convergence, admission monitoring, replica lifecycle,
ingress withdrawal and recovery, diagnostics, Desktop recovery, and remaining
ingress acknowledgement work. Keep implemented behavior separate from deployment
migration and proposed capabilities. Process cleanup details remain in the
existing graceful API shutdown guides.

## Conversation execution control

[会话执行控制：暂停、继续与终止](./execution-control.md) documents the implemented
ownership, durable control, local pause/resume and termination behavior. Append
completed stages there and update its capability and compatibility boundaries.
Keep future adapters and rollout proposals in the linked upgrade plan; implementation
status does not imply deployment acceptance.

The [Sandbox Job restart recovery proposal](./proposal/sandbox-job-restart-recovery.md)
describes the capacity incident, how to verify exit after a host restart, and
the rollout and acceptance plan.

## Event Inbox

The [user guide](./en/guides/event-inbox.mdx) and [中文用户指南](./zh-Hans/guides/event-inbox.mdx) cover the three entry points, receipt visibility, and opening a conversation. For binding configuration, rollback, and diagnostics, see [平台操作文档](./operations/event-inbox.md). The [Always-on Agents proposal](./proposal/always-on-agents.md) tracks rollout conditions and future capabilities.

## Knowledgebase functional documentation

Maintain current behavior in matching `en/guides/knowledgebase/` and
`zh-Hans/guides/knowledgebase/` routes. Both language menus include the six pages:

| Page                     | Maintained content                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `document-parsing`       | Format routing, inheritance, provider validation, snapshots and runtime requirements          |
| `chunking`               | Automatic/structured splitting, previews, token budgets and source evidence                   |
| `retrieval-pipeline`     | Vector/Keyword/Graph, fusion, index prerequisites, finalization and code organization         |
| `faq`                    | Entries, creation-only configuration, projections, APIs and citations                         |
| `faq-semantic-exclusion` | Negative matching, cache/prewarm, replenishment budgets and failures                          |
| `wiki`                   | Configuration, source-derived pages, generation, visibility and remaining deletion boundaries |

The completed FAQ, semantic-exclusion, parser and retrieval implementation plans
have been removed. Their feature pages retain deployment and quality acceptance
requirements; Git history preserves the original decisions and test evidence.
Unfinished work is tracked separately in the bilingual proposals:
[chunking extensions](./en/proposals/knowledgebase-chunking-next.mdx) /
[分块扩展](./zh-Hans/proposals/knowledgebase-chunking-next.mdx) and
[durable deletion](./en/proposals/knowledgebase-durable-deletion.mdx) /
[持久化删除](./zh-Hans/proposals/knowledgebase-durable-deletion.mdx).
The combined chunking and Wiki plans have been removed. Implementation completion
and deployment acceptance remain separate; retiring a plan does not declare
acceptance passed.

中文功能入口：[文档解析](./zh-Hans/guides/knowledgebase/document-parsing.mdx)、
[分块](./zh-Hans/guides/knowledgebase/chunking.mdx)、
[检索与融合](./zh-Hans/guides/knowledgebase/retrieval-pipeline.mdx)、
[FAQ](./zh-Hans/guides/knowledgebase/faq.mdx)、
[语义反例排除](./zh-Hans/guides/knowledgebase/faq-semantic-exclusion.mdx)、
[Wiki](./zh-Hans/guides/knowledgebase/wiki.mdx)。中英文页面同步维护。

## Project-backed Spaces functional documentation

The Project-and-files upgrade is implemented. Its old implementation plan has
been removed and consolidated into the existing [English Spaces guide](./en/guides/spaces.mdx),
[中文功能文档](./zh-Hans/guides/spaces.mdx), [English architecture](./en/architecture/spaces-content.mdx)
and [中文架构文档](./zh-Hans/architecture/spaces-content.mdx).
These pages retain the unclosed native-browser download byte check and distinguish
historical acceptance from newer content-platform and released-package validation.
Do not treat that remaining acceptance task as unimplemented Project ownership or
reintroduce the retired standalone Space Volume and migration design.

## Announcements, notifications and Agent Outbox

- [Announcements and notifications](./en/guides/notifications.mdx) · [公告与通知中心](./zh-Hans/guides/notifications.mdx)
- [Agent Outbox](./en/guides/agent-outbox.mdx) · [助手发件箱](./zh-Hans/guides/agent-outbox.mdx)
- [Human decisions on supplier delays](./en/guides/human-decisions.mdx) · [人工决定：确认供应商延期](./zh-Hans/guides/human-decisions.mdx)
- [Notification delivery and integration](./en/guides/notification-delivery.mdx) · [通知投递与集成](./zh-Hans/guides/notification-delivery.mdx) cover plugin handoff, delivery states, shared protocols, APIs, deployment and recovery.

The bilingual feature guides replace the former notification operations document
and completed announcement implementation-plan index.

- Delivery states, API access, troubleshooting and upgrades are covered in the notification guides above. Plugin authors use the bilingual [notification channel SDK guide](../packages/plugin-sdk/docs/notification-channels.md).

## Project navigation and shared Files

Maintain the implemented behavior in matching language routes:

| Feature                                                          | English                                                                | 简体中文                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Project directories, pins, ordering, experts, and workspace tabs | [Project navigation and workspace](./en/guides/project-navigation.mdx) | [项目导航与工作区](./zh-Hans/guides/project-navigation.mdx)            |
| Shared file operations, previews, volume bindings, and limits    | [Shared Files Workbench View](./en/guides/shared-files-workbench.mdx)  | [共享文件 Workbench View](./zh-Hans/guides/shared-files-workbench.mdx) |

These guides replace the completed project-navigation, Workbench-reuse, and shared-files plans. Keep current capabilities and integration limits here; local acceptance logs and superseded proposals do not belong in the feature guides.
