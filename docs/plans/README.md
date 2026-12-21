# 后续计划与验收记录

已实现的功能从[文档索引](../README.md)进入。这里保留尚未完成的设计、验收依据和测试样例。历史记录只说明对应版本的验证范围。

## 仍有独立方案的工作

- [按调用方绑定 Runtime Capability](./caller-scoped-runtime.md)。第一阶段已验收，见[功能说明](../zh-Hans/guides/caller-scoped-runtime.mdx)。后续评估后台执行器与其余项目操作。
- [Agent 发件箱产品与实施计划](./2026-12-16-agent-outbox.md)。按通知类型配置收件对象、渠道与发送权限。D1–D7 已通过，第一阶段实施与验证中。
- Cloud 的 [React 19 远程视图](./PLAN_react_19_remote_view_runtime.md)、[移除 Nx](./PLAN_remove_nx.md) 和 [CRUD Observable 完成语义](./PLAN_finite_observable_crud.md)。
- [多实例整改](./PLAN_multi_instance_remediation.md)的受控回归与后续阶段。
- [群组智能体需求](./tag.mdx)与[助手和 MCP 任务导出](../zh-Hans/plans/2026-09-04-agent-plugin-runtime-export-assistant-mcp-tasks.md)。
- [会话执行控制](../proposal/issue-1217-execution-pause-and-termination.md)的未接入执行器及[客户端和全链路验收](../proposal/issue-1217-execution-control-phase-4.md)。
- [Project 流水线](./project-pipeline/README.md)与[开源版和 Pro 交付边界](./2026-12-01-core-pro-change-split.md)中的未完成项。

## 已交付功能的后续工作

下列内容仍需评估或单独验证，不作为当前功能承诺。

| 当前功能                                                              | 后续工作                                                                                                                     |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [Assistant 运行中心](../zh-Hans/guides/assistant-activity-center.mdx) | 评估 Bosi 自然语言查询、资源与用量、外部 CLI 独立控制及交付回执汇总。另验真实控制回执、断线撤权、多实例负载与读屏体验。      |
| [API 身份与范围](../zh-Hans/architecture/api-identity-and-scope.mdx)  | 按模块复核旧端点的默认范围和共享查询助手，覆盖跨租户和跨组织访问。                                                           |
| [GraphRAG](../zh-Hans/guides/graphrag.mdx)                            | 评估社区摘要和全局检索、评测集与隔离审计，以及 Neo4j 或 RDF/Fuseki 后端。                                                    |
| [插件资源](../zh-Hans/guides/plugin.mdx)                              | 复核安装幂等、数据库约束、事务补偿、组件可见性和升级卸载。补验安装状态界面、钩子隔离与审计、账号绑定和逐工具审批。           |
| [智能体演进](../zh-Hans/architecture/agent-evolution.mdx)             | 验证真实迁移、接口分页与校验、提供方契约、指针并发、重放和隔离。按领域补充评测门槛、详情与翻译，发布插件前确认 SDK 版本。    |
| [模型用量](../model-billing.md)                                       | 单独评估异步完成通知、对话卡片、交付体验、动态汇率和多币种结算。                                                             |
| [Cut](../agent-plugins/cut.md)                                        | 根据真实任务评测决定工具取舍。独立媒体作业与 MCP 任务的生命周期联动、外部客户端动态切换工具和已发布 SDK 兼容性需要单独验证。 |

## 兼容与验收待核对项

- 逐个核对可继承资源的读写范围、默认值来源及覆盖结果。旧方案里的统一 `/effective` 路由和 `sourceScope`、`effectiveScope` 字段仍需按资源确认，客户端不能假定所有接口都提供。
- 检查历史助手、集成和客户端密钥的实体绑定与技术用户。复核代用户请求的授权策略以及租户内技术用户并发创建时的唯一性。
- 外部运行时使用实际凭据验证调用、取消与交付恢复。图片和视频生成按部署的适配器核对用量、价格快照与扣点，单独记录手工验收结果。

## MCP 验收边界

按照[发布与接入指南](../zh-Hans/guides/mcp-publication.mdx)配置目标环境。发布前核对数据库同步后的启动结果，分别验证真实 OAuth 提供商、跨实例 Tasks 和 Apps 的恢复。各客户端的验收重点如下。

| 客户端        | 重点验证                                                                      |
| ------------- | ----------------------------------------------------------------------------- |
| WorkBuddy     | 工具、API 密钥、OAuth、指令、应用渲染、反向工具审批和任务状态。               |
| Codex         | 工具、API 密钥、OAuth、指令、应用文本降级和任务行为。                         |
| Xpert ChatKit | 平台会话、外部连接的 OAuth、工具与指令、iframe 应用、反向工具审批和任务状态。 |

## 历史记录

- Cut 的[文件与协议](./2026-09-14-cut-mcp-batch1-acceptance.md)和[打包工作流](./2026-09-15-cut-mcp-batch2-acceptance.md)，以及 [MCP 能力调查](./xpert-mcp-capability-gap-investigation-2026-08-19.md)。
- [助手资料](./QA_assistant_profile_hover_card.md)、[原生调用](./2026-09-22-native-agent-invocation-acceptance.md)、[编码执行查看器](./2026-10-07-coding-cli-acceptance.md)和[文件工作区](./VERIFY_assistant_file_workspace_access_2026-10-09.md)。
- [Spaces 首轮交付](./DELIVERY_xpert_spaces_phase1.md)。当前归属与访问规则见 [Spaces](../zh-Hans/guides/spaces.mdx)。
