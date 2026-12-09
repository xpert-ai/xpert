# Notification channel providers

Use `@NotificationChannel(channelId)` on a Nest provider implementing `INotificationChannel`, and list the provider in the native plugin's module. This uses the normal StrategyBus lifecycle, including organization/tenant lookup and removal. Channel IDs are names, not a platform enum. An Agent Plugin can declare the ID in `appConfig.notifications.channels`, but a native plugin provides the transport.

`NotificationChannelRegistry` extends `BaseStrategyRegistry`, reusing discovery, scoped lookup, plugin source tracking and unload. Channel IDs such as `lark` and `email` are independent of package names, so this category does not use `NamedProviderRegistry` or its plugin-qualified declaration preflight. The notification registry validates IDs and implementations, rejects cross-plugin collisions in the same scope and retains the base class's same-plugin replacement behavior. Initial discovery errors fail module initialization; rejected hot registrations are logged while the current provider and later lifecycle events remain available. Chat transports remain reusable within plugins; SMTP does not need chat or inbound webhook methods.

## Ownership and flow

| Owner           | Responsibility                                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Business source | Notification content, current visibility, allowed decisions and the final business result.                                   |
| Platform        | Provider discovery, scoped configuration, queues, attempts, quiet hours, history and decision authorization.                 |
| Channel plugin  | Configuration descriptors and validation, external recipient resolution, transport and authenticated callback normalization. |
| Cloud / Desktop | Generic descriptor-driven forms, responsive columns and dirty-state tracking.                                                |

Outbound flow: business source → platform queue → channel provider → external service. Decision flow: plugin-authenticated callback → platform checks against the original delivery and current authorization → business source commits the result. A new channel implements this contract without adding channel branches to the dispatcher or clients. Lark owns Feishu delivery; SMTP currently implements the same contract as a built-in provider.

## Provider contract

| Method                                | Responsibility                                                                                                                                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `form(context)`                       | Describe authorized choices and defaults without credentials. Configuration availability does not guarantee recipient eligibility or delivery.                                                                         |
| `normalize(context, config, version)` | Interpret the supplied version, validate choices and live access, and return canonical configuration at the provider's current `configVersion`. Reject unsupported versions or invalid references; preserve the input. |
| `resolve(context, config)`            | Resolve canonical configuration into recipient-bound delivery capabilities and a target fingerprint. Return `null` when no eligible destination exists; dependency failures may reject. Resolution does not send.      |
| `acceptsInbound(evidence, reply)`     | Purely recognize authenticated evidence matching this channel's reply protocol. A match grants no recipient or business authority. Omission disables this matching path only.                                          |

These four methods do not persist configuration, change identity bindings or execute business decisions. Normalization is idempotent under unchanged configuration and context. Reads may consult current connection and identity state, so successful configuration validation is not a permanent delivery authorization. `acceptsInbound` classifies inbound protocol evidence; the resolved destination's `acceptsReply` separately matches the sender to a recipient. The host still checks message correlation, revisions and business permission.

The context binds tenant, organization and user to a host-authorized request or persisted delivery. Its integration reads recheck invocation permission; identity reads are limited to that recipient. Do not accept recipient IDs, addresses, credentials or arbitrary URLs from the notification configuration. Keep connection setup and secrets in the plugin's integration model.

`send` receives authorized text/navigation plus a stable attempt ID. Return `accepted` only with a positive provider acknowledgement. An ambiguous timeout returns `unknown`; the host does not blindly resend it. `sendDecision` is optional; omit it in link-only mode. Decision sends must return the provider message and private conversation IDs. `acceptsReply` checks normalized sender evidence against the current destination; include `identity` when the destination is backed by a host identity row, allowing the host to fence that row during a business decision.

Native ingress authenticates callbacks before invoking `platform.notifications.channel-decisions.v2.capture`. Its scope includes `channel`, `integrationId`, tenant and organization from the verified integration, never from a tool argument. `PrivateDecisionReply.sender` contains opaque `recipientId` and optional `subjectId`. `capture` acknowledges durable intake only. The host rechecks the original message, conversation, attempt, config revision, recipient fingerprint and business authorization before committing a decision.

Configuration uses `schemaVersion: 2` at the application envelope, a host-owned optimistic `revision`, and a provider-owned `configVersion` for each entry in `channels`. Provider versions are independent of the host envelope revision. Both clients render the portable field/option descriptors; no provider-specific frontend module is necessary.

To validate an extension, register it under a new ID and exercise configuration and real dispatcher code. Include organization isolation, uninstall, unavailable integrations, invalid configuration, rebinding, original-recipient decisions and ambiguous send recovery. See `channel-provider.spec.ts`, `notification.registry.spec.ts` and the Lark provider as examples.

## Localization and feature boundaries

Keep host UI copy in the host locale catalogs and channel-owned display copy in the plugin's existing server locale catalogs. Form labels, options, card instructions and feedback must resolve semantic resource keys through the central i18n adapter; do not embed bilingual literals or language branches in provider or business code. Keep catalog keys aligned across supported languages and include these resources in the package.

The host passes complete localized labels to `updateDecision`; the channel selects presentation language using trusted locale context and its central locale fallback. Without a supported locale, use English. Integration names and business-authored content remain data. Cloud uses the shared `i18n` pipe and Desktop uses `localizedText`, so configuration comparison never depends on translated labels.

Channel delivery does not depend on the Assistant output store. Shared recipient scope, fingerprints and quiet-hour calculations live at the notification layer; business-source storage and decision transactions stay with their owners. Existing chat transports may be reused inside a plugin without making the notification contract depend on chat capabilities.

Operational configuration, delivery states and coordinated upgrades are documented in [Announcements and notifications](../../../docs/en/guides/notifications.mdx). This protocol uses `platform.notifications.channel-decisions.v2`; do not interpret legacy callback payloads as v2 evidence.

## Business output handoff

`PluginAgentEventSource.outputs` is a separate source capability that can use these channels; implementing a channel does not require producing Assistant outputs. The source saves its domain result and pending handoff together in its own business transaction. The host scans enabled bindings under the recipient's identity.

| Source method                          | Contract                                                                                                                                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listPending(context, limit)`          | Return due, unacknowledged references from the current binding. Each reference supplies `kind`, `key`, `revision`, `recipientId`, `publishedAt` and `schemaVersion: 1`; the business recipient must match the bound user. |
| `acknowledge(context, ref, messageId)` | Confirm handoff after the host commits. Repeated handoff of one reference uses the same platform message ID; a conflicting ID returns `conflict`.                                                                         |
| `defer(context, ref, retryAt)`         | Defer only the failed item. A null retry time isolates an immutable-reference or acknowledgement conflict without blocking other items.                                                                                   |
| `resolveForRecipient(context, ref)`    | Resolve current visibility and authorized presentation. Superseded or forbidden members are omitted. An unavailable member may retry during dispatch and is hidden during user queries.                                   |

The host atomically stores the logical output, enabled-channel deliveries, their members and dispatch tasks. One tenant, organization, plugin, kind, output key and recipient identifies one logical output. Repeated handoff must also match the original binding and its revision, output revision and publication time. Changed business results require a distinct output key. A digest contains at most 20 currently visible members.

Channel providers do not own this source state or its business decision transaction. Action notifications can also use a channel independently of Assistant outputs. See the [Agent Outbox guide](../../../docs/en/guides/agent-outbox.mdx) for recipient configuration and the [source contract](../src/lib/agent-event/index.ts) for the full API.

# 通知渠道 Provider

原生插件在 Nest Provider 上标注 `@NotificationChannel(channelId)`，实现 `INotificationChannel` 并加入模块 providers。平台复用现有插件注册、作用域和卸载机制。纯文件 Agent Plugin 仅声明需要的渠道标识。

`NotificationChannelRegistry` 直接继承 `BaseStrategyRegistry`，复用发现、作用域查找、插件来源和卸载。`lark`、`email` 等渠道 ID 独立于插件包名，因此不使用 `NamedProviderRegistry` 及其插件限定名声明预检。通知注册表负责 ID 和实现校验、拒绝同一作用域内跨插件重名，并沿用基类对同一插件实例替换的处理。初始发现失败会中止模块初始化；动态注册冲突记录日志并保留当前 Provider，后续生命周期事件仍可处理。插件内部可以复用原聊天发送实现，SMTP 无需实现聊天或入站 Webhook 方法。

## 职责与流程

| 归属            | 职责                                                                    |
| --------------- | ----------------------------------------------------------------------- |
| 业务来源        | 通知内容、当前可见性、允许的审批选项及最终业务结果。                    |
| 平台            | Provider 发现、作用域内配置、队列、发送尝试、静默时段、历史和审批授权。 |
| 渠道插件        | 配置描述与校验、外部收件人解析、发送实现、回调认证与归一化。            |
| Cloud / Desktop | 根据描述渲染通用表单，统一处理响应式列数和 dirty 状态。                 |

发送：业务来源 → 平台队列 → 渠道 Provider → 外部服务。审批：插件认证回调 → 平台核对原投递和当前权限 → 业务来源提交结果。新增渠道只需实现此协议，不增加调度器或客户端的渠道分支。飞书投递归属 Lark 插件，SMTP 目前是实现相同协议的内置 Provider。

## Provider 协议

| 方法                                  | 职责与边界                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `form(context)`                       | 描述当前授权范围内的选项和默认值，不暴露凭据；可配置不保证收件人可用或投递成功。                                                  |
| `normalize(context, config, version)` | 按输入版本解释配置，校验选项及当前访问权限，返回当前 `configVersion` 下的规范配置；不支持的版本或无效引用必须拒绝，输入保持不变。 |
| `resolve(context, config)`            | 将规范配置解析为绑定当前收件人的发送能力及目标指纹；无合格目标返回 `null`，依赖故障可以抛错，解析本身不发送消息。                 |
| `acceptsInbound(evidence, reply)`     | 纯判断已认证证据是否匹配本渠道回复协议；匹配不授予收件人或业务权限，省略此方法只关闭这条匹配路径。                                |

这四个方法不持久化配置、不变更身份绑定、不执行业务决定。配置和上下文不变时，规范化应保持幂等；读取可以核对最新连接及身份状态，因此配置校验成功不构成永久投递授权。`acceptsInbound` 判断入站协议归属，返回目标上的 `acceptsReply` 判断发送人是否匹配收件人；原消息、版本及业务权限仍由平台核对。

插件负责配置描述、默认值、校验与版本转换、外部身份解释、消息发送和回调认证。平台上下文只允许读取当前租户/组织中有调用权限的集成及当前收件人的绑定；配置保存引用与选项，凭据留在集成中。

发送方法收到平台持久化的 attemptId。只有明确收到渠道成功回执才能返回 accepted；结果不确定返回 unknown。审批能力可选，插件负责把渠道身份转换为通用 sender 证据。平台校验原消息、会话、尝试编号、配置版本、当前绑定和业务权限；接收回调不等于审批通过。

安装配置版本为 schemaVersion 2；revision 由宿主管理，每个渠道的 configVersion 由插件管理。配置描述同时驱动 Cloud 和 Desktop，新增渠道无需添加平台前端适配文件。发布时先发布提供上述接口的共享 SDK/contracts，再更新插件最低依赖版本并协调升级宿主和客户端。

## 国际化与功能边界

宿主通用文案在宿主语言资源维护；渠道名称、字段、选项、卡片提示和回执文案在插件已有的服务端语言资源维护。通过集中式 i18n 适配器引用语义键，不在 Provider、业务逻辑或组件中嵌入双语文案及语言分支。各语言键保持一致，资源随包发布。

平台向 `updateDecision` 传递完整本地化标签，插件按可信语言上下文选择展示语言；没有支持的语言时默认英文。集成名称和业务提供的内容保持原值。Cloud 使用公共 `i18n` pipe，Desktop 使用 `localizedText`；dirty 比较只看配置值。

通用投递不能依赖助手输出存储。收件人范围、摘要和静默时段计算在通知层共享，业务来源各自管理存储和审批事务；渠道可以在插件内部复用聊天发送实现，不要求通知协议具备聊天能力。配置、投递状态及协调升级见[公告与通知中心](../../../docs/zh-Hans/guides/notifications.mdx)。

## 业务输出交接

`PluginAgentEventSource.outputs` 是可以使用通知渠道的独立来源能力，实现渠道不要求生产助手输出。来源在自己的业务事务中同时保存领域结果与待交接标记，宿主在接收人身份下扫描已启用的绑定。

| 来源方法                               | 约定                                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `listPending(context, limit)`          | 从当前绑定返回到期且未确认的引用。每条提供 `kind`、`key`、`revision`、`recipientId`、`publishedAt`、`schemaVersion: 1`；业务接收人必须与绑定用户一致。 |
| `acknowledge(context, ref, messageId)` | 宿主提交后确认交接。相同引用重试复用同一平台消息 ID；确认不同 ID 返回 `conflict`。                                                                     |
| `defer(context, ref, retryAt)`         | 只延后失败项；空重试时间用于隔离不可变引用或确认冲突，不阻塞其他事项。                                                                                 |
| `resolveForRecipient(context, ref)`    | 解析当前可见性及获准展示的内容。已取代或无权限的成员剔除；暂不可用的成员派发时可重试，用户查询时隐藏。                                                 |

宿主在同一事务内保存逻辑输出、已启用渠道的投递、成员关系和派发任务。租户、组织、插件、类型、输出键与接收人共同标识一个逻辑输出；重复交接还必须匹配原绑定及修订、输出修订和发布时间。变更后的业务结果使用独立输出键，每份摘要最多包含 20 个当前可见成员。

渠道 Provider 不拥有来源状态或业务审批事务；动作通知也可以独立于助手输出使用渠道。接收设置见[助手发件箱](../../../docs/zh-Hans/guides/agent-outbox.mdx)，完整 API 见[来源契约](../src/lib/agent-event/index.ts)。
