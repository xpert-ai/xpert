# Xpert 动态子智能体与 ChatKit Workbench

2026-12-13 · 方案已确认，已完成分批开发，等待分批验收。初次调查基于 `xpert@11f945b06`、`chatkit-js@7c40292b` 的 develop 分支。

## 实施进度

第 0 至 6 批按两个仓库各自的开发顺序划分。第 3 批涉及 Xpert 与 ChatKit-JS，需要配套使用。下文保留原始调查和设计，实际启用方式与边界以此节为准。

| 批次                     | 当前状态                                                                             | 验收边界                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 · Xpert 基线           | `b259e11f7` 上完成，24 个文件                                                        | 32 组 398 项通过，含隔离 PostgreSQL、Redis、LangGraph 与 HTTP 测试。当前锁定的 ChatKit types 0.30.0 缺少上游代码已使用的接口，本地临时使用 0.31.0 验证                                   |
| 1 · ChatKit Workbench    | `b29bd487` 上完成，26 个文件                                                         | UI 包 3,017 项通过、1 项条件跳过。Chrome 实测桌面分栏与 360px 抽屉，包含后端恢复数据回放和模拟并行任务。另行开启的主会话停止后立即刷新测试在原始基线和当前版本均失败，等待请求确认后通过 |
| 2 · 上下文与同步执行     | 新增 DynamicSubagents 中间件、spawn_agent 和独立检查点                               | 两个同名任务并发，分别继承和不继承。子工具原文只在子图中出现。审批后从原检查点继续                                                                                                       |
| 3 · 异步执行及 Workbench | 后台受理、租约、结果投递、审批、独立活动与通知状态                                   | 父回合先结束，两种上下文均可后台继续。结果进入原线程独立工具对，受限读取不暴露原始参数。桌面和 360px 窄屏已用测试接口回放                                                                |
| 4 · 按需迁移和回归       | 针对显式指定的本地工具启用隔离。保留旧工作流，修正父级用量统计、暂停重调度和审批续跑 | 已检查混合派发、旧工具兼容、结果防重、作用域、数据库竞争及上下文增量。没有修改线上定义或历史数据                                                                                         |
| 5 · 子任务指令边界       | 保留父历史，在 fork 子模型请求中说明角色并按输入 ID 标记当前任务                     | 实测父级要求派发时，子级读取历史代号并返回，原始任务、父消息和工具权限不变                                                                                                               |
| 6 · 模式冲突             | 报错指出锁定值、请求值以及没有启动子任务，移除省略参数重试的建议                     | 实测冲突后父级说明原因，未另起默认模式的任务。模型仍可发起新的独立调用                                                                                                                   |

### 实际使用和回退

1. 在试点 Assistant 的主 Agent 上连接内置中间件“动态子智能体”（`DynamicSubagents`），保留需要的工具和审批规则。没有连接它的 Assistant 不会多出 `spawn_agent`。临时子任务使用当前已授权的定义，不能从任务参数指定另一个 Assistant。首版限制为主 Agent 派发一层。
2. 在中间件中设置 `context` 和 `returnMode`，默认 `fork` 和 `sync`。分别使用 `lockContext`、`lockReturnMode` 固定某一项。未锁定的值可由单次工具调用指定，冲突的锁定值会被拒绝。异步要求已发布定义、持久化输入消息，以及可用的服务端加密配置、任务控制、后台调度和 Handoff 消息服务。草稿用同步模式验证。
3. 确认部署环境已启用已有的 Agent Invocation、任务控制、执行活动和可靠回传表及相应队列。无需为此功能增加数据库字段。后台从持久化的加密初态启动，重新校验原调用人及目标，不重读最新父历史。完成后用新工具调用 `read_agent_result` 交付结果。结果和通知各有状态，重复消费沿用持久化收据。遇到崩溃后无法证明副作用是否完成的任务，保留结果未知状态，需核对后处理。
4. 在主聊天点击任务行打开 Workbench。同步消息沿用现有流。后台活动由可见面板每 5 秒读取一次，最多显示 100 项，缺失或截断会提示。公开工具名和状态、模型公开文字、最终回复可见。受限展示隐藏具体工具名及正文。关闭面板不影响服务端执行或通知。后台结果与子图中间过程分别存储，父级消息不合并子图。
5. 旧工具按需在 `isolatedFollowers` 填入以逗号分隔的本地 Agent key。默认留空。仅直接相连、仅接收 input、同一 Assistant 下且没有输出、记忆写回、流程路由、嵌套、审批依赖等不兼容项的本地工具可用。保留工具名和原调用 ID，固定 `task + sync`。不满足条件时继续旧编译流程。模板、跨 Assistant、Workflow Task 和历史记录不批量改写。
6. 回退旧工具时移除对应 key。停用前先停止新派发并核对所有待执行、待审批和待通知任务，再重新发布或移除中间件。当前版本会核对执行定义哈希，更新定义可能使未启动的任务失败或阻止旧结果进入新定义。不要替换正在使用的加密密钥。展示层可独立关闭 `workbench.externalAssistants.enabled`。

### 本地验收与限制

在真实编译的 LangGraph 调用模型的位置记录请求，用确定性的模型和工具响应进行对比。两个同名 worker 的每次工具输出从 12 字节扩大到 12,000 字节时，父级下一次请求的角色、内容和工具信息序列化后均为 596 字节，以 cl100k_base 估算均为 156 tokens，父消息序列化均为 5,104 字节，子工具标记均未出现。子任务的模型输入和检查点增大。上述数据不等于供应商计费，也不能推断总费用降低。当前上下文继承聚焦文本、摘要与已闭合工具对，不复制原始附件、私有推理和 UI 元数据。

本地已发布的试点 Assistant 使用真实模型验证了四种组合。测试时关闭两个固定开关并暂时断开长期记忆，每组新建对话。父级消息先给出代号，再要求委派，委派输入不含代号。两种 fork 均返回代号，两种 task 均返回 UNKNOWN。两次异步均在父回合结束后自动回传一次。复测后恢复原长期记忆挂载，保留两项模式可选。task 只控制对话历史继承，授权的外部记忆和工具需要单独评估。同步工具只返回子任务最终文本，父模型回答时仍可能增加说明。审批界面和生产环境仍需单独验收。

在本地 Chrome 中重载上述四个真实会话，展开主回复的“用时”，点击“子智能体 · 读取上轮代号”。Workbench 均显示预期的上下文模式、返回模式与子级原文。两组后台记录同时显示“已通知父智能体”。此次检查覆盖历史回放，运行中的流式展示需另行核对。

## 建议决策

让父 Agent 在运行时按需创建同一 Assistant 下的临时 worker，无需事先在 Studio 连线，也不创建或发布 Assistant。每个 worker 独立运行多轮模型和工具调用。用户在主会话看到紧凑的任务行，在 Workbench 查看各自的执行记录。

**上下文继承与结果返回是两个独立设置，本次交付覆盖全部四种组合。** 在 Assistant 的子智能体设置中配置默认值，动态派发时可分别指定。同步和异步都支持多个子 Agent 并行，区别在于父 Agent 是否需要等待该子任务。

| 上下文模式          | 同步等待 `sync`                                     | 异步通知 `async`                                                            |
| ------------------- | --------------------------------------------------- | --------------------------------------------------------------------------- |
| 继承父消息 `fork`   | 用派发时的历史核对当前问题，父 Agent 等到结论再回答 | 带着当前上下文后台调查，父 Agent 继续其他工作，调查结束后主动通知原父 Agent |
| 不继承父消息 `task` | 只用委派输入做独立计算，父 Agent 等到计算结果再继续 | 只用委派输入后台处理，父 Agent 立即继续，处理结束后主动通知原父 Agent       |

建议新入口默认使用 `fork + sync`，保留现有入口原有行为。异步通知由服务端可靠投递，父 Agent 无需轮询，用户无需再发一条消息。父 Agent 已结束当前回合时，平台在原会话、原线程唤醒同一父 Agent 处理结果。向已完成的子 Agent 追加新任务不在本次范围内。

### 对上下文的实际影响

设 H 是派发前父 Agent 可用的历史，包含当前用户请求和已经闭合的工具轮次。D 是父 Agent 发起委派的 AI 消息。下面用同一轮混合派发说明两项设置。

```text
父模型本轮输入     system(parent) + H
子 A · fork/sync   system(A) + snapshot(H) + task A + A 自己的后续消息
子 B · task/async  system(B) + task B + B 自己的后续消息
父模型继续         system(parent) + H + D + ToolMessage(A, final A) + ToolMessage(B, accepted)
B 终态后           父级届时的上下文 + 宿主完成通知(B) + 授权读取的最终结果(B)
Workbench         A、B 各自新增的可展示消息、工具活动、状态和最终结果
```

父级只等待 A 的最终结果与 B 的受理回执。异步模式会额外消耗简短回执、完成通知及结果读取的上下文。两种模式都只向父级交付一次最终结果，不回传子任务中间消息。任务描述和最终结果应保持精简，长报告用已有受权文件或资源卡交付。使用 `fork` 的 worker 需要分别处理继承的前缀，全局 token 费用、检查点存储和聊天历史体积可能上升，不能承诺总成本下降。

## 1. 已有能力与迁移边界

后端路径相对 `packages/server-ai/src/`。

| 入口                                                                                                                                                                                                          | 当前行为                                                                                                                                                                                                | 迁移建议                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [本地 follower](../../packages/server-ai/src/agent-invocation/native-agent.compiler.ts#L186)                                                                                                                  | 预先连线，运行时按选择和 required 过滤。工具模式回一条 ToolMessage，另有子 channel 和 memories 写回。工作流模式可将完整消息放入节点 channel                                                             | 保留原有数据流。需要强隔离的委派走新执行入口，禁止整体合并子 channel                                            |
| [Collaborator](../../packages/server-ai/src/shared/agent/xpert.ts#L119)                                                                                                                                       | 支持选中已发布的外部 Assistant，按调用编译。用 [externalAssistantState](../../packages/server-ai/src/shared/agent/external-assistant-state.ts) 浅拷贝共享状态并剔除调用方技能选择，回最终回复或业务结果 | 当前模型历史与可读 state 不是同一范围。不能把默认未读到父历史视为保密边界。跨 Assistant 不自动扩大历史访问范围  |
| [delegate_tasks](../../packages/server-ai/src/agent-invocation/parallel-delegation.ts#L46)                                                                                                                    | 使用 Send 并行调用已选外部 Assistant，按原顺序聚合结果。单独的审批和结束节点不能走批量捷径                                                                                                              | 保留已有工具及 checkpoint。普通多次 spawn 可直接使用现有 Send。只有模型实际缺少并行调用能力时再考虑统一批量入口 |
| [Workflow Task](../../packages/server-ai/src/xpert-agent/workflow/task/index.ts#L138)                                                                                                                         | `subagent_type` 从预连线节点选，运行时实例化，输入任务和 sys，返回最后一条内容。此处未设置标准调用关联元数据                                                                                            | 新执行补全 `invocationKind` 和 `sourceToolCallId`，保持原工具名、参数、路由和输出                               |
| [模板子 Agent](../../packages/server-ai/src/xpert-agent/template-subagents/template-subagent-runtime.service.ts#L190)                                                                                         | 已按需编译内存定义，有独立目录、namespace、权限复核、恢复与结果复用。[初态](../../packages/server-ai/src/xpert-agent/template-subagents/template-subagent-runtime.service.ts#L372) 显式 `messages: []`  | 复用执行生命周期和隔离思路，保留模板默认只收任务的约定。无需伪造模板绑定来创建 worker                           |
| [Side Chat](../../packages/server-ai/src/chat-conversation/side-chat-fork.service.ts#L1) 和 [对话分支](../../packages/server-ai/src/chat-conversation/conversation-branch/conversation-branch.service.ts#L63) | 分别从已封存回复、指定历史消息分出用户可继续的会话或线程                                                                                                                                                | 派发发生在正在运行的回合中。创建可见会话、复制历史并切换 thread 会增加生命周期和访问控制成本                    |
| [上下文压缩](../../packages/server-ai/src/xpert-middleware/context-compression.middleware.ts#L214)                                                                                                            | 对现有消息做预算控制、摘要和裁剪                                                                                                                                                                        | 保留，允许父子独立压缩。`fork` 从父级当前有效历史开始，`task` 不带父级摘要                                      |
| [原生执行](../../packages/server-ai/src/agent-invocation/native-agent.strategy.ts#L23) 与 [后台 Assistant Task](../../packages/server-ai/src/agent-invocation/assistant-task-adapter.ts#L48)                  | 原生图由父 checkpoint 恢复，`background: false`。现有 `xpert-task` 支持后台和恢复，当前适配器返回任务回执                                                                                               | 同步复用原生图。异步优先复用后台执行器，补齐独立初态、子图恢复、执行归属和最终结果读取                          |
| [Runtime 可靠回传](../../packages/server-ai/src/handoff/runtime-messaging/README.md)                                                                                                                          | 已有事务发件箱、收件箱、消费去重和原线程续跑。通知只带引用，进度不触发结果续跑                                                                                                                          | 仅异步派发绑定 `dispatch.replyTo`。复用已有投递、授权和线程控制，补齐子 Agent 结果读取权限及工具                |

### 模型输入实测

在 [模板集成用例](../../packages/server-ai/src/xpert-agent/template-subagents/template-subagent-runtime.spec.ts#L359) 的临时副本中，用真实图编译器、内存存储和模拟模型串起 `leader → primary → worker → check_evidence`，在模型调用点记录角色、内容和调用 ID。给 leader 添加历史问答，三层任务使用不同文本，工具原文和最终回复也使用不同标记。

- 默认配置下，leader 看得到历史问答。primary 首次只看到自己的 system 和 `template-task`，worker 首次只看到自己的 system 和 `worker-task`。只有 worker 看到 `raw-tool-output`。primary 收到 `Evidence verified`，leader 收到 `Template report complete`。
- 将 worker 的 `historyVariable` 设为 `messages`，首轮输入出现 `human(template-task) → AI(tool_call=worker) → human(worker-task)`。委派调用还没有对应 ToolMessage。这不是可安全重放的对话前缀。
- 指向 `primary_channel.messages` 时，该夹具里的 worker 后续模型请求只剩 system。模拟模型依赖工具结果判断完成，导致模拟工具被调用 199 次，原有次数断言失败。这个次数只描述该实验，不能推导线上频率。

原因可见 [stateModifier 和 callModel](../../packages/server-ai/src/xpert-agent/commands/handlers/subgraph.handler.ts#L1325)。模型默认从当前 Agent channel 读取历史，`historyVariable` 会持续替代这个来源。全局 `state.messages`、模型当前 channel、持久化的 ChatMessage 是三种不同的数据。**只在启动时注入一次父历史，后续始终读取子 Agent 自己的 channel。**

## 2. Xpert 后端设计

### 2.1 两项设置与动态创建

在 Assistant 设置的子智能体区域提供两个独立选择器。已配置的子 Agent 可以固定选项或沿用 Assistant 默认值。对动态创建的 worker，父 Agent 可按本次任务选择允许的模式。

| 设置     | 工具字段     | 可选值                                      | 建议默认值 |
| -------- | ------------ | ------------------------------------------- | ---------- |
| 上下文   | `context`    | `fork` 继承父消息，`task` 不继承父消息      | `fork`     |
| 结果返回 | `returnMode` | `sync` 同步等待，`async` 异步完成后主动通知 | `sync`     |

两个字段分别解析。已固定的选项优先，未固定的选项按本次显式参数、Assistant 默认值、新工具默认值依次确定。调用不能改写固定值或越过权限边界。冲突或不支持的组合在启动前返回明确错误，不静默改成另一模式。派发时持久化实际生效的两项值，重试、重启和恢复沿用原值。旧入口没有这些字段时仍走旧逻辑。

建议由平台提供可在 Assistant 上启用的内置委派工具，沿用现有中间件挂载机制和普通 ToolNode。先在试点 Assistant 启用，其他 Assistant 的工具列表保持不变。模型可以用下面的调用派发任务。

```ts
spawn_agent({
  title: '核对退款口径',
  input: '沿用当前筛选条件，核对退款是否重复扣减。只返回结论和证据位置。',
  context: 'fork',
  returnMode: 'sync'
})

spawn_agent({
  title: '独立核算退款总额',
  input: '按已授权销售模型汇总 11 月华东区已完成退款，返回总额和查询依据。',
  context: 'task',
  returnMode: 'async'
})
```

- `input` 必填，`title` 可选，用于任务行。`task` 应在输入中明示任务所需条件。上下文预算由平台处理，无需模型计算消息数。
- 模型负责决定任务和分工。宿主绑定调用身份、Assistant 版本、父 execution、项目、有效模型与允许的能力。调用参数不接受任意 DSL、system prompt、用户 ID、消息数组、凭据或 checkpoint。临时 worker 由同一已授权定义派生，保留必要规则与被授权的工具、中间件、知识库和技能，按调用重新绑定。不要递归运行父级完整 workflow、入口模板、标题、目标循环或消费主会话追加输入。
- 建议首版允许主 Agent 创建多个并行 worker，worker 默认不再暴露 spawn。现有模板内部的静态嵌套保持原状。审批、plan mode、访问范围、并发和预算限制在宿主执行边界落实。后续按真实场景扩展深度。
- 优先使用现有管理端可配置的内置中间件注册和平台私有执行器，工具只声明参数与说明。执行器从已验证的编译上下文获取权限，不能因设置了 `leaderKey` 丢失根入口的能力过滤，也不能直接复制根的全部动态资源。

### 2.2 截取历史与启动

先按 `context` 选择初态。两种返回模式使用同一套规则。

- **继承父消息（fork）**。只读取派发时的父消息前缀与有效摘要，按下述步骤 1–4 建立独立副本。之后父级的新消息、其他分支结果及压缩操作不会同步到子级。
- **不继承父消息（task）**。跳过父历史提取，根 `messages` 和子 channel 的 `messages` 都从空数组开始，不复制父摘要、历史变量、旧工具结果、父输入或其他消息通道。只追加显式委派任务及授权输入。保留必要的系统规则、项目权限与工具授权，禁止通过中间件或历史回退自动补入父对话。

两种模式都从受信调用上下文获取执行身份，共用步骤 5–7。

1. 从 [routeAgentToolCalls](../../packages/server-ai/src/xpert-agent/commands/handlers/agent-navigation.ts#L8) 与 [已有派发快照](../../packages/server-ai/src/xpert-agent/commands/handlers/agent-tool-snapshots.ts#L1) 取本批统一的父状态。现有快照是浅层状态，限本批恢复使用。通过 [ToolNode](../../packages/server-ai/src/xpert-agent/commands/handlers/tool_node.ts#L82) 的受信运行时取得调用 ID 和状态。不从数据库取最新消息，不把快照本身作为子初态。
2. 抽取与父模型一致的历史选择逻辑，读取派发前可用的当前 channel、摘要及已生效的压缩结果。处理父级显式 historyVariable、禁用历史和当前用户输入。禁止借全局 messages 找回已禁用的历史。自定义来源不能验证时，返回可处理的诊断，允许父模型明确改用 task。
3. 用当前 tool call ID 定位来源 AI 消息。保留它之前的完整前缀，包括本轮用户请求、已完成的工具轮次。整个正在派发的 AI 工具调用块及其已有的部分回执一并留给父级处理。同批兄弟获得相同前缀。不存在可靠边界时不猜测。对更早的工具轮次校验一一配对，裁剪以完整轮次为单位。不伪造成功、失败或中断回执。
4. 按允许的消息类型构造独立 BaseMessage，保留必要的角色、内容、消息 ID 和成对的调用 ID。复用图序列化器或类型化构造器，避免浅拷贝共享嵌套对象或丢失消息类型。剔除私有思考、控制事件、过期凭据及 UI 数据。附件只保留仍可授权的引用。system 与项目规则由宿主重新生成，保留摘要一次。
5. 以独立初态初始化 worker 的 `messages` 和 `channelName(workerKey).messages`，二者是现有图的两种读路径，送模型时只组装一次。清空父 `toolCall`、inputReceipt、待消费 follow-up、checkpoint 指针及无关 channel。借 [agent-input](../../packages/server-ai/src/xpert-agent/agent-input.ts#L19) 的收据机制准确追加一次子任务，不重放父输入。首个 checkpoint 后只从子状态恢复。[fork 请求组装](../../packages/server-ai/src/xpert-agent/dynamic-subagents/worker-host.ts)在系统消息中说明子任务已经启动，仅在模型请求中按子任务输入 ID 增加标记，避免把父级的委派、等待和转述要求误当作子任务。任务正文保留用户角色。
6. 使用现有 `AgentInvocationRuntime`，每次派发创建独立的 execution、AbortController 与稳定的 `fork_<invocationId>` namespace。保留原 threadId 作为父级归属与回传目标，令 child.parentId 指向直接调用者。宿主根据调用 ID 和父范围幂等，核对任务、版本、两项模式及适用的前缀摘要。异步受理前将初态或其不可变引用保存到子执行可恢复的存储中。父工具批次提交后派发快照会清空，后台 worker 不得依赖临时快照或重新读取最新父历史。
7. 对话消息隔离与资源隔离分别实现。只给 worker 任务所需的 sys、受权工作区和受限能力。私有临时文件与 memory 写入使用 invocation 范围，不继承父级写回配置。项目文件、外部系统等已授权写入仍可能真实发生，需要原审批与冲突处理。消息分支不提供文件回滚。

### 2.3 同步等待与异步主动通知

两条路径都从子图**本次新增**的输出中提取明确终态。保留精简结论、业务 outcome 和必要的产物引用。不得把继承的 AI 消息、工具调用、进度、整个 Command.update、子 channel、summary 或 memories 当成结果。普通失败保留原因、已执行范围和必要证据。等待审批、取消中或结果未知都不能当成已完成。

#### 同步等待（sync）

使用原生子图，父 Agent 等待该调用完成。成功或可恢复失败时，ToolNode 按原 `tool_call_id` 写入一条最终 ToolMessage，已有机制同步根和父 channel。中断审批后从原 invocation 和 checkpoint 恢复。同步路径不注册异步结果回传，避免再唤醒父 Agent。

#### 异步主动通知（async）

1. **受理后立即返回**。服务端持久化 invocation、执行初态、调度意图和原始收件人，确定可恢复后，通过原工具调用只回一条精简的 `{ status: 'accepted', invocationId }`。父 Agent 此时就能继续调用工具或结束当前回合。未受理时给出错误，不返回虚假成功。重复派发同一调用只复用原回执。
2. **后台独立执行**。由可恢复的后台执行器运行子图，按原授权身份和固定版本重新校验资源。父回合正常结束、浏览器断开或关闭 Workbench 不会终止它。子任务不占用父线程写锁，也不能让父线程因等待其完成而一直停在 settling。复用 [后台能力检查](../../packages/server-ai/src/agent-invocation/invocation-runtime.ts#L119)，验证现有 `xpert-task` 能否承载临时定义及独立初态。若有缺口，在宿主后台适配层补齐，不能只把原生策略的 background 改为 true，或用未持久化的 Promise 代替调度。
3. **终态触发回传**。派发时由宿主填写 [dispatch](../../packages/plugin-sdk/src/lib/agent/runtime/dispatch.ts#L30)，固定 requestId、sourceMessageId 和 replyTo 中的原 conversationId、threadId、xpertId、agentKey，保留调用方身份及 parentExecutionId。子任务成功、失败或确认取消后，[Invocation 存储](../../packages/server-ai/src/agent-invocation/typeorm-invocation.store.ts#L130) 在提交终态的同一事务中写入 [结果投递记录](../../packages/server-ai/src/handoff/runtime-messaging/runtime-message-outbox.ts#L48)。普通进度只更新 Workbench，不触发父级模型调用。
4. **主动唤醒父 Agent**。复用 Handoff 队列、[收件箱](../../packages/server-ai/src/handoff/runtime-messaging/runtime-message-inbox.service.ts#L82) 与 [RuntimeMessageContinuationService](../../packages/server-ai/src/handoff/runtime-messaging/runtime-message-continuation.service.ts#L185)。后台向原父 Agent 发送宿主生成的完成事件，携带受信 invocation 引用。父级在续跑时通过受权结果工具读取该次最终结果，以工具数据进入父 messages。该工具调用使用自己的新 ID，不能给原 spawn 调用再追加第二条 ToolMessage。子任务文本不能提升为用户或系统指令。无需父 Agent 定时查状态或等待用户追问。
5. **可靠消费**。同一 invocation 和原收件人共享唯一消费键，重试、重复事件、不同结果修订或同步取回与通知竞争时只消费一次。保留原消费 executionId，已开始且结果不确定时核查原执行，不自动重跑模型或子任务。投递失败单独记录并可恢复，不能覆盖子任务真实终态。结果工具应在续跑时按原调用范围授权，不能仅凭 invocationId 读取其他任务。

| 通知到达时的父级状态             | 处理方式                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 仍在执行或同批工具回执尚未提交   | 先入队，等待原线程释放写入权。父任务可继续，禁止在进行中的模型请求里插入消息                         |
| 已正常完成、线程空闲             | 自动在原线程启动一次父 Agent 后续回合，保留派发关联和此时最新的父上下文，由父 Agent 决定如何整合结果 |
| 暂停、审批中                     | 保存待处理结果，遵守原暂停和审批边界。恢复后重新校验并处理，不自动批准                               |
| 用户明确停止、目标失效或权限撤销 | 阻止自动续跑，记录原因。不能改投当前打开的线程或让旧通知绕过用户停止                                 |

父级主动停止时按既有执行归属取消受控子树，独立停止某个子任务不影响兄弟任务。子任务需要人工操作时沿用审批机制，单独标记待处理，批准后恢复原子图。终态通知与审批通知各自去重。异步调度必须验证父回合正常结束与用户显式停止的区别。

### 2.4 不让展示数据变成父答案

模型输入由图管理。同步执行的 UI 消息可继续存放于父回复的结构化内容中。异步执行必须在父回复封存后仍能独立记录过程，按子 executionId 读取和回放，父回复只保留任务入口与关联，不持续改写已结束的回复。两条路径保留 `executionId`、`parentExecutionId` 和内容 ID。子 Agent 只发送新产生的可见内容，继承历史不重放到 SSE。现有 [事件转换](../../packages/server-ai/src/xpert-agent/agent.ts#L213) 过滤 internal 并按 tags 静音，需要验收新 worker 的文字、工具、资源卡和终态都带对身份且未被误静音。

[chat.handler](../../packages/server-ai/src/xpert/commands/handlers/chat.handler.ts#L1225) 同时聚合展示消息、纯文本 result 和最后的 ON_AGENT_END。[runs/wait](../../packages/server-ai/src/ai/thread.controller.ts#L410) 也按流拼接文本。纯文本拼接本身不区分 execution。新模式应让子事件进入展示记录，父执行的 outputs、最终状态、纯文本 API、复制主答案和后续引用只按父级可见答案生成。保留旧 workflow 的显式输出语义。不要仅在前端折叠。

[上下文用量查询](../../packages/server-ai/src/xpert-agent-execution/queries/handlers/get-thread-context-usage.handler.ts#L22) 按 threadId + agentKey 找最近执行。若 worker 沿用父定义 key，应对主用量查询和实时事件增加根执行范围校验，避免误显示子上下文。授权和审批仍需能解析回真实定义，不能只改一个随机 agentKey。

## 3. ChatKit-JS Workbench

前端路径相对 `chatkit-js/packages/chatkit-ui/src/`。ChatKit 的 `docs/guides/external-assistants-workbench.md` 明确将 sub_agent 留在内联组。建议升级同一个原生视图，不增加远程 View、第二个聊天会话或另一套消息渲染器。

1. **主会话**。在 `components/thread/messages/assistant-content.tsx` 中为有明确身份的子执行渲染单行入口，显示任务名、状态、耗时，运行中可显示当前可公开动作。并行时分别列出，同名按执行区分。不开抢焦点的自动弹窗。已匹配的派发工具行沿用 `lib/agent-invocation-presentation.ts` 去重，派发失败、尚未关联和未知旧记录保留原显示。
2. **执行列表和详情**。把 `workbench/external-assistant/external-assistant-runs.ts` 及 `ExternalAssistantView.tsx` 的投影泛化为共用执行视图，保留旧 tab key 和导航链接。用 `invocationKind` 区分子智能体、外部助手，提供父子路径、同批切换、返回列表和回到父消息。主聊天继续可用。窄屏采用详情与返回导航。关闭详情仅改变显示。
3. **消息过程**。复用 `buildAssistantRenderTree`、`MessageList` 和现有 Markdown、文件、资源卡、工具行。以委派任务开头，随后按顺序显示公开进度、单行可展开工具步骤、嵌套子执行和最后回复。详情不重复父历史，不接受额外用户消息。工具标签使用后端 title/message 和已有本地化逻辑。对静音或未记录过程明确显示可用范围，不从私有 checkpoint 或 reasoning 猜补。
4. **实时与恢复**。同步执行沿用主流 ON_AGENT_START / END 和按执行标记的消息，历史从 [ConversationAgentRunsService](../../packages/server-ai/src/ai/conversation-agent-runs.service.ts#L54) 恢复摘要，从同一回复的内容还原过程。异步执行按子执行独立订阅或增量读取，主流结束后仍能更新。按会话、线程和 executionId 定位，按父 executionId + sourceToolCallId 合并派发。跨消息段、重连和重放按稳定 ID 去重，优先保留已确认终态。更新 `WorkbenchShell`、`useExecutionFocus`、`lib/message-navigation.ts`，支持分页定位。切换会话清理选择，历史副本不对原 run 发控制请求。
5. **兼容与权限**。建议首版在支持新视图的宿主启用，尊重 `workbench.externalAssistants.enabled === false` 的内联回退。Side Chat 和没有可打开目标的宿主保留 `AgentRunGroup`。无 kind 不按名字猜。核对 [受限投影](../../packages/server-ai/src/ai/runtime-presentation.ts#L130) 和 [历史摘要](../../packages/server-ai/src/ai/agent-run-summary.ts#L11)，两者目前都会省略分类信息。对允许查看子执行的普通用户，在实时与历史的白名单中对齐必要的展示字段，继续屏蔽原始输入、工具参数、内部错误和诊断信息。无权限保持原裁剪。状态补查也要执行同样的裁剪。
6. **控制**。[cancel 路由](../../packages/server-ai/src/ai/thread.controller.ts#L543) 仅对 external_assistant 调用独立取消命令。首版 sub_agent 详情只读，外部 Assistant 保留原控制。后端验证子树归属、并发隔离和终态证据后再对可控执行启用停止。批准仍走原会话审批流程，允许从详情定位审批点。

7. **模式与通知状态**。详情展示实际生效的“继承父消息 / 不继承父消息”和“同步等待 / 异步通知”。异步任务行区分已受理、运行中、待审批和执行终态，另显“待通知父 Agent / 父 Agent 已接收 / 通知受阻”。原工具回执成功或父回复结束都不能把子执行标记为完成。父 Agent 续跑回复可定位到原任务，用户查看详情不会消费结果或触发续跑。

当前安装的 `@xpert-ai/xpert-sdk` 已声明两种 invocationKind。同步展示优先使用现有字段和 SDK Client。异步过程记录优先评估复用 `agent-invocation/activity` 的分页、游标和保留机制。核对新设置、执行摘要、通知状态及独立过程读取的契约缺口，确需扩展时单独评审授权、旧客户端兼容与 SDK 类型。不能从工具名或提示词推断模式，也不能直接套用 Coding 专有视图。

## 4. 发布、回退与验收

| 批次                   | 交付                                                                                    | 验收与回退                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 0 · 基线               | 对齐模板取消终态证据、审批测试夹具、子事件身份与受限投影。补 Workflow Task 后续执行关联 | 原有工具与历史不改写。覆盖正常、受限、分支副本和旧客户端                                                           |
| 1 · Workbench          | 现有 sub_agent 即可点击，保留旧 tab key、外部助手和群组记录                             | 流式、刷新、深链、重复调用、并发交错、窄屏和主题切换。关闭新显示即可回内联                                         |
| 2 · 上下文与同步执行   | 试点 Assistant 增加两项配置，接入 spawn_agent 和独立子图，验证 fork/sync 与 task/sync   | 核对真实模型请求、checkpoint、配置优先级与结果单次写回                                                             |
| 3 · 后台执行与主动通知 | 接入持久化调度、原线程可靠回传、独立过程展示，验证 fork/async 与 task/async             | 四种组合和混合派发全部通过才视为本次功能完成。停用入口只阻止新任务，保留已受理任务的恢复、通知和读取               |
| 4 · 按需迁移           | 确认无 memories、输出变量、路由和中断依赖后，逐个让现有本地工具委派复用隔离执行器       | 已发布定义和历史 checkpoint 按原版本恢复。旧任务不补发通知。模板和跨 Assistant 继续默认 task，跨边界共享需独立授权 |

**上线验收的关键断言**

- 对四种组合做参数化测试。父历史、父摘要、派发后的追加消息和子工具输出分别放入唯一标记。`fork` 子模型只继承派发前的有效内容一次，`task` 子模型看不到任何父历史或摘要，两者都能读到自己的后续工具结果。验证设置固定值、单次指定、默认值和恢复一致。
- 同一批同时派发慢速异步任务与快速同步任务。阻塞异步执行完成，确认父模型已收到同步结果和异步受理回执并能继续。再释放异步任务，确认无需用户输入、模型轮询或保持浏览器连接，父 Agent 自动收到通知并取到正确结果。每个原调用 ID 只有一个 ToolMessage，同步任务不产生第二次通知。
- 让异步任务分别在父线程忙、空闲、待审批、显式停止、撤权时完成。覆盖多任务乱序完成、队列重复投递、通知早于回执、服务重启、任务失败与取消。验证无错投、无重复消费、无审批绕过、无父子互相等待。父回合结束后 Workbench 仍能展示进度和历史。
- 固定父输入、相同任务描述和相同最终结果。让子工具分别产生短输出和长输出，放入唯一标记。对比同一模式下父模型后续实际请求，标记出现次数为 0，父输入 token 不随子工具输出长度线性增长。另计子消耗、总计费、checkpoint 字节数和主历史返回大小。
- 两个同名 worker 同批启动，读取相同父约束，分别写入不同标记。交错输出、某个暂停审批、父级追加消息、恢复后无串流、无抢消费、无重复执行。模拟空结果、异常、未知状态和取消竞态。子模型不能把继承来的父回复当成本次成果。
- 在实际 ChatKit 中点击运行中任务、展开工具、切换同级、返回父消息、断网重连、刷新和分页。核验公开过程顺序、产物权限、失败提示、主回复复制与用量。受限身份、撤权、多租户以及历史复制场景分别检查。旧客户端仍能内联阅读。

## 5. 初次调查的验证范围

以下为初次调查时的现有功能基线，使用工作区 Node 22.23.4。未启动真实模型、数据库或联调产品界面。临时诊断副本已删除，未改变原测试与运行时代码。本次补充的四种组合与异步回传仅完成源码核对和方案设计，仍需按第 4 节实施验收。

- Xpert，Corepack pnpm 10.24.0，10 组 Jest 共 94 项，90 通过、4 失败。模板取消用例单独复跑仍期望 cancelled、实际 cancelling。[终态校验](../../packages/server-ai/src/agent-invocation/invocation-control-evidence.ts#L139) 在缺少可确认结束的证据时保留 cancelling，模板适配器返回裸状态。迁移需让宿主确认子图退出并完成清理，保留不确定状态，不弱化通用校验。
- 另 3 项来自 `agent-tool-concurrency.spec.ts`。夹具仅存 messages，而 [findToolCallOrigin](../../packages/server-ai/src/xpert-agent/queries/handlers/tool-call-origin.ts#L12) 要求 channel.agent.key 和通道名相符。临时给该夹具默认值和 reducer 补齐 agent.key，与 origin 用例合跑 16/16 通过。原始基线仍计为失败。此结果不能视为线上审批失败。
- ChatKit-JS，Corepack pnpm 10.11.0，6 组 Vitest 共 84 项全部通过，覆盖执行树、流式更新、关联去重、现有外部助手投影、内联消息和执行定位。尚未验收新方案。

复现基线命令分别在两个仓库执行，使用支持花括号展开的 shell。

```sh
# xpert
corepack pnpm exec jest --config packages/server-ai/jest.config.ts --runInBand --runTestsByPath \
  packages/server-ai/src/xpert-agent/{template-subagents/template-subagent-runtime,collaborators/collaborators.integration}.spec.ts \
  packages/server-ai/src/xpert-agent/commands/handlers/{agent-tool-checkpoint,agent-tool-checkpoint-saver,agent-tool-concurrency,agent-navigation}.spec.ts \
  packages/server-ai/src/{xpert-agent/queries/handlers/tool-call-origin,ai/conversation-agent-runs.service,agent-invocation/native-agent.compiler,shared/agent/sub-agent}.spec.ts

# chatkit-js
cd packages/chatkit-ui
corepack pnpm exec vitest run src/workbench/external-assistant/external-assistant-runs.test.ts \
  src/lib/{agent-run-render-tree,agent-invocation-presentation,stream-agent-runs}.test.ts \
  src/components/thread/messages/ai.agent-runs.test.tsx src/workbench/useExecutionFocus.test.tsx
```
