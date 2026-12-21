# Workbench 通用文件只读预览

**2026-12-19 · 契约变更已批准 · 通用方案尚未实施**

用户从交付卡打开 V1 时，即使工作区已更新到 V2，预览和下载也必须对应 V1。Xpert 负责文件授权和预览插件资格，ChatKit 负责选择并隔离渲染器，插件只解析和展示本次交付的内容。新增一种文件格式时，开发者只需实现预览 View 并取得平台授权，ChatKit 无需添加该插件的标识或格式分支。

## 1. 当前交付与后续范围

本轮先保留已在本地 Xpert 验收的 Office 专用实现。三个插件提供隐藏的按需 View，ChatKit 通过 `officeViews`、固定的插件和入口清单、`workbench.office.preview.read` 以及 Office 文件结构校验完成只读预览。DOCX、PPTX、XLSX 各两个版本的验收结果只覆盖这套实现。

后续实施时一次性切换到通用协议。删除 Office 专用清单、命令和路由，不保留旧命令别名、双协议探测或内置 Office 渲染器。保留按版本读取、独立下载授权、预览沙箱以及工作区编辑入口。

首期只接入**当前会话有权读取原件的已交付 Artifact 版本**。其他 View、资源卡、公开链接、缩略图或转换后的 PDF 沿用各自的授权范围。能展示衍生内容，不代表可将原件交给另一个插件。

## 2. 复用现有契约

| 现有能力                                                                                                                     | 在本方案中的职责                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [IXpertViewExtensionProvider](../../packages/plugin-sdk/src/lib/view-extension/provider.interface.ts)                        | 复用 `getViewManifests()` 和 `getRemoteComponentEntry()` 声明 View 和提供 HTML。                            |
| [View 注册来源](../../packages/plugin-sdk/src/lib/strategy.ts)                                                               | 通过 `ViewExtensionProviderRegistry.getSource(provider)` 取得加载器登记的插件身份、作用域和可用的版本信息。 |
| [View Host](../../packages/server/src/view-extension/view-extension.service.ts)                                              | 复用 `agent.workbench`、列表、实时 Manifest、组件入口、功能激活和当前访问范围。                             |
| [会话 Artifact 读取](../../packages/server-ai/src/chat-conversation/commands/handlers/read-conversation-artifact.handler.ts) | 按会话、Artifact 和版本校验交付关联、业务访问权及内容完整性。                                               |
| [View 文件访问](../../packages/contracts/src/view-extension/model.ts)                                                        | `fileAccess` 和 `resolveViewFile()` 处理来源 View 拥有的文件，不给接收原件的渲染器新增文件查询能力。        |
| [内容编辑器](../../packages/plugin-sdk/src/lib/content-resource/editor.ts)                                                   | 用户主动选择编辑工作区文件时，`content.resolveFile()` 独立解析当前路径和编辑权限，不能用它读取历史交付。    |

现有 Manifest 缺少两项独立信息，即插件支持的文件格式，以及宿主是否认可该 View 接收原件。只使用客户端命令名无法区分两者。在 ChatKit 外维护另一份格式映射可以免改契约，但插件声明与映射需要分别更新，且仍需可信的授权来源。因此采用以下扩展。

## 3. 已批准的契约差异

### 3.1 插件声明与宿主确认

在 [view-extension/model.ts](../../packages/contracts/src/view-extension/model.ts) 增加两个接口。

```ts
/** A supported file format and its corresponding filename extensions. */
export interface XpertFilePreviewFormat {
  /** Canonical MIME type without parameters or wildcards. */
  mimeType: string
  /** Lowercase filename extensions without a leading dot. */
  extensions: string[]
}

/** Read-only rendering capability for host-authorized file content. */
export interface XpertFilePreviewDefinition {
  /** Explicitly supported file formats. */
  formats: XpertFilePreviewFormat[]
  /** Maximum accepted source file size in bytes. */
  maxBytes: number
}
```

在现有接口的指定位置各增加一个可选字段，其他字段保持原样。

```diff
 export interface XpertWorkbenchViewOptions {
+  /** Declared read-only rendering capability. Grants no file access. */
+  filePreview?: XpertFilePreviewDefinition

 export interface XpertExtensionViewManifest {
   runtime?: {
     featureProviders?: XpertViewFeatureProvider[]
+    /** Host-confirmed preview eligibility. Provider declarations are ignored.
+     * Grants no access to a particular file.
+     */
+    filePreview?: true
   }
```

`workbench.filePreview` 由插件声明。`runtime.filePreview` 只能由 Xpert 生成，缺省即没有资格。二者都不能替代文件读取授权。普通 View 无需增加字段。

### 3.2 客户端命令

在 [view-extension/client-commands.ts](../../packages/contracts/src/view-extension/client-commands.ts) 增加一个常量。

```ts
/** Read the single file bound to an isolated preview instance. */
export const WORKBENCH_FILE_PREVIEW_READ_COMMAND = 'workbench.file.preview.read'
```

复用 `invokeClientCommand` 和 `clientCommandResult`。请求载荷严格为 `{}`。成功结果在浏览器中通过结构化克隆交付 `{ success: true, fileName, mimeType, blob }`。文件名只保留末段。不给插件传递路径、文件标识、原件 URL、会话凭据或令牌。浏览器的 `Blob` 不进入服务端共享类型。

在 `xpert-sdk-js/packages/core/src/view-extension.ts` 同步上述类型和常量，并通过 `src/index.ts` 导出。现有 `Client.viewHosts` 和 `Client.workbench` 方法签名不变。**本次批准范围不涉及修改 `@xpert-ai/plugin-sdk`、新增 HTTP API、注册表或数据库结构。**

## 4. 声明与授权

首批三个系统插件沿用已有的预览 View。以下标识用于平台授权配置和验收，不写入 ChatKit。

| 插件                             | 公开 View Key                            | 文件类型  | 原件上限 |
| -------------------------------- | ---------------------------------------- | --------- | -------- |
| `@xpert-ai/plugin-docx-editor`   | `docx_editor.files__docx_editor.preview` | DOCX      | 40 MiB   |
| `@xpert-ai/plugin-pptx-editor`   | `pptx_editor.views__pptx_editor.preview` | PPTX      | 25 MiB   |
| `@xpert-ai/plugin-office-editor` | `office.files__office.preview`           | XLSX、XLS | 25 MiB   |

以电子表格预览为例，以下片段属于插件返回的 Manifest。插件不填写 `runtime`。

```ts
const previewOptions = {
  activation: { requiredFeatures: ['platform.workspace-files'] },
  workbench: {
    openMode: 'on-demand',
    menu: { enabled: false },
    filePreview: {
      formats: [
        {
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          extensions: ['xlsx']
        },
        { mimeType: 'application/vnd.ms-excel', extensions: ['xls'] }
      ],
      maxBytes: 25 * 1024 * 1024
    }
  },
  clientCommands: [{ key: WORKBENCH_FILE_PREVIEW_READ_COMMAND, required: true }]
} satisfies Pick<XpertExtensionViewManifest, 'activation' | 'workbench' | 'clientCommands'>
```

Xpert Server 在 `packages/server/src/view-extension/` 集中实现预览策略。

1. **确认来源。** [Manifest 规范化](../../packages/server/src/view-extension/view-extension.utils.ts) 当前会读取 Provider 自报的 `source.plugin`。授权必须根据实际注册来源，核对系统作用域、插件包名、Provider、View 及批准的格式。仅安装为系统插件不足以获得原件。忽略插件自报的 `runtime`，保留已有的 `featureProviders` 派生语义。
2. **检查完整声明。** 只接受 `agent.workbench` 中按需加载、隐藏菜单、协议版本 1 的 iframe Remote Component。唯一必需命令为通用读取命令。禁止 `fileAccess`、顶层和组件内的 actions。先检查原始声明，防止当前用户看不到的写操作在权限过滤后被误判为不存在。
3. **限制格式。** 格式列表与扩展名列表非空。MIME 精确且不含参数或通配符，扩展名小写且不含前导点。拒绝重复、冲突、超出批准范围的声明。`maxBytes` 必须为正安全整数，实际大小同时受来源、宿主和插件上限约束。
4. **逐次授权。** 列表、单个 Manifest、入口加载均校验当前来源、激活条件、用户和资源范围。列表缓存仅保存声明，不能复用其他请求的确认结果。[受限访问投影](../../packages/server/src/view-extension/view-extension.permission.service.ts) 不得新增原件交付能力。权限或插件变化时清空相应资格。
5. **解决冲突。** 同一格式有多个获准实现时，由平台在当前范围选出已配置的默认实现。未能唯一确定时，宿主不确认冲突格式。返回的格式必须与确认范围一致，避免通过同一 View 的其他格式间接放行。若客户端仍收到多个匹配项，则停止预览。

## 5. 从交付卡到只读预览

1. ChatKit 将 `useWorkbenchViews` 的 `officeViews` 改为 `filePreviewViews`。声明预览能力或专用命令的 View 一律从普通菜单、深链接、通用导航和恢复标签页中排除。只有当前作用域中同时具备声明和宿主确认的 View 才能成为候选。
2. 为指定版本绑定会话、`artifactId`、`artifactVersionId`。在同一会话中重复打开同一版本复用标签页，V1 与 V2 使用独立实例。通过 `Client.workbench.downloadArtifact()` 读取原件。读取失败只能重试该版本，不能取当前工作区文件或最新版本。
3. 用授权响应的规范化 MIME 精确匹配。类型缺失或为通用二进制时，用文件名末段的扩展名辅助匹配。明确冲突时停止。保留文本、Markdown、CSV/TSV、HTML、图片、音视频和 PDF 的现有处理及安全限制。新插件格式无需加入 ChatKit 固定的 `FileKind` 枚举。
4. `RemoteFilePreview` 替换 `OfficePreview`。加载前重新获取 Manifest，核对当前作用域、来源、入口、命令及匹配格式，再请求 HTML。声明变化或确认失效时终止本次交付。缺少合格插件时提示无法预览，独立授权的下载仍可用。
5. 每个实例使用独立的 `sandbox="allow-scripts"` iframe。保留限制联网、嵌套页面、表单和外部资源的 CSP。校验消息来源窗口、沙箱来源、协议、实例、作用域、请求标识和空载荷。只向绑定实例成功交付一次，不连接普通 View 命令路由、协作或写入会话。保留主题、语言和可见性同步。
6. 作用域变更、撤权、插件卸载或标签关闭时，取消在途读取，移除消息监听并销毁对应 iframe。已交付的字节无法撤回，因此必须在交付前完成校验。下载与编辑工作区文件始终使用各自授权路径。

**格式校验随渲染器迁移。** ChatKit 保留通用大小和路由校验。三个插件在调用解析引擎前校验实际文件内容。保留现有 XLS 文件头检查、OOXML 必需条目、路径与重复条目校验，以及 ZIP 实际解压限制。最多 4096 个条目，单项 64 MiB，合计 128 MiB。文件损坏或超限时停止渲染，不尝试其他插件。电子表格仍只展示可见工作表前 200 行、100 列的缓存值，不执行公式或打开外链。

## 6. 后续实施与验收

| 顺序 | 仓库                    | 交付与验证                                                                                                                  |
| ---- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1    | `xpert`、`xpert-sdk-js` | 同步第 3 节的契约和导出，验证普通 View 无需改动，客户端能读到宿主确认。                                                     |
| 2    | `xpert`                 | 落实来源与资格校验。覆盖自报确认、同名 Provider、未批准格式、隐藏写操作、受限访问、冲突、缓存和撤权。                       |
| 3    | `xpert-plugins`         | 三个插件声明格式，迁移格式校验和命令。测试损坏文件、虚假 MIME、超限压缩包及只读交互。                                       |
| 4    | `chatkit-js`            | 切换通用容器，删除 Office 专用映射和命令。验证伪造消息、重复读取、切换会话、普通导航隔离及无插件状态。                      |
| 5    | 联合验收                | 先部署支持新契约的服务端，再协调切换插件和 ChatKit。混合版本不提供旧协议回退。用相同构建与打包方式比较 npm 压缩和解包体积。 |

联合验收应在真实 Xpert 上覆盖有项目和无项目的助手。每种格式交付 V1 和 V2，将当前工作区路径指向 V2，再打开 V1。核对预览 Blob、下载原件与对应版本的 SHA-256，确认无写入、无工作区当前文件读取。核验 DOCX 无法编辑、PPTX 可翻页、XLSX 可切表，以及标签复用、主题与窄屏行为。

最后接入一个 ChatKit 从未内置的测试格式。仅新增插件声明和平台授权即可打开，撤销资格后不再交付原件。以此验证格式扩展已经脱离 ChatKit 的插件清单。
