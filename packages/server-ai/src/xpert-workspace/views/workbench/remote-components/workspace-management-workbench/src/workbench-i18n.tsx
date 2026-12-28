import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { ResourceKey } from './workbench-model'

export type WorkbenchCopy = {
    zh: boolean
    shellTitle: string
    shellDescription: string
    workspace: string
    refresh: string
    resources: string
    soon: string
    clear: string
    loading: string
    retry: string
    previous: string
    next: string
    requestFailed: string
    page: (current: number, total: number) => string
    count: (value: number) => string
    resourceLabel: (resource: ResourceKey) => string
    resourceDescription: (resource: ResourceKey) => string
    searchPlaceholder: (resource: ResourceKey) => string
    noResources: (resource: ResourceKey) => string
    noMatchingResources: (resource: ResourceKey) => string
    loadingResource: (resource: ResourceKey) => string
    selectResource: (resource: ResourceKey) => string
    selectResourceDescription: (resource: ResourceKey) => string
    status: (status: string) => string
    loadingDetail: string
    loadingAdditionalStatus: string
    review: string
    revision: string
    statusLabel: string
    current: string
    preview: string
    access: string
    workspaceContext: string
    capabilityControlled: string
    statusSummary: string
    currentResourceStatus: (resource: ResourceKey) => string
    selectToInspect: string
    installPreview: string
    bindingPreview: string
    selectToolsetBinding: string
    selectSkillPreview: string
    selectResourceStatus: string
    noAssistantDraftChanged: string
    previewGenerated: string
    currentResourceLoaded: string
    details: string
    files: string
    tools: string
    mcpCapabilities: string
    revisionValidation: string
    overview: string
    restrictedFileAccess: string
    noReadableFiles: string
    noTools: string
    additionalStatus: string
    items: string
    type: string
    state: string
    schemas: string
    tables: string
    variables: string
    documents: string
    index: string
    provider: string
    nodes: string
    createProject: string
    projectName: string
    descriptionOptional: string
    cancel: string
    creating: string
    createAndBind: string
    workspaceUnboundDescription: (workspaceName: string) => string
    label: (key: string) => string
}

const copy = (zh: boolean): WorkbenchCopy => ({
    zh,
    shellTitle: zh ? 'Workspace 管理' : 'Workspace management',
    shellDescription: zh
        ? '在一个工作台中管理工作区能力与配置。'
        : 'Manage workspace capabilities and configuration in one workbench.',
    workspace: zh ? '工作区' : 'Workspace',
    refresh: zh ? '刷新' : 'Refresh',
    resources: zh ? '工作区资源' : 'Workspace resources',
    soon: zh ? '稍后' : 'Soon',
    clear: zh ? '清除' : 'Clear',
    loading: zh ? '正在加载' : 'Loading',
    retry: zh ? '重试' : 'Retry',
    previous: zh ? '上一页' : 'Previous',
    next: zh ? '下一页' : 'Next',
    requestFailed: zh ? '加载失败' : 'Request failed',
    page: (current, total) => (zh ? `第 ${current} 页，共 ${total} 页` : `Page ${current} of ${total}`),
    count: (value) => (zh ? `${value} 项` : `${value} items`),
    resourceLabel: (resource) =>
        ({
            skills: 'Skills',
            toolsets: 'Toolsets / MCP',
            xperts: 'Xperts',
            databases: 'Databases',
            env: 'Env',
            knowledgebases: 'Knowledgebases',
            connectors: 'Connectors'
        })[resource],
    resourceDescription: (resource) =>
        zh
            ? {
                  skills: '技能包、文件与安装预览',
                  toolsets: '工具集与 MCP 能力',
                  xperts: '智能体与编排配置',
                  databases: '数据库、Schema 与健康状态',
                  env: '环境与变量掩码状态',
                  knowledgebases: '文档与索引状态',
                  connectors: '插件资源与连接健康'
              }[resource]
            : {
                  skills: 'Packages, files, and install previews',
                  toolsets: 'Toolsets and MCP capabilities',
                  xperts: 'Agents and orchestration',
                  databases: 'Schemas and connection health',
                  env: 'Environments and masked variables',
                  knowledgebases: 'Documents and indexing status',
                  connectors: 'Plugin resources and health'
              }[resource],
    searchPlaceholder: (resource) =>
        zh
            ? `搜索${{ skills: '技能', toolsets: '工具集', xperts: 'Xperts', databases: '数据库', env: '环境', knowledgebases: '知识库', connectors: '连接器' }[resource]}名称、描述或类型`
            : `Search ${{ skills: 'skill', toolsets: 'toolset', xperts: 'Xpert', databases: 'database', env: 'environment', knowledgebases: 'knowledgebase', connectors: 'connector' }[resource]} name, description, or type`,
    noResources: (resource) =>
        zh
            ? `暂无${{ skills: '技能', toolsets: '工作区工具集', xperts: 'Xperts', databases: '数据库', env: '环境', knowledgebases: '知识库', connectors: '连接器' }[resource]}资源`
            : `No ${{ skills: 'skills', toolsets: 'workspace toolsets', xperts: 'Xpert', databases: 'database', env: 'environment', knowledgebases: 'knowledgebase', connectors: 'connector' }[resource]} resources`,
    noMatchingResources: (resource) =>
        zh
            ? `没有找到匹配的${{ skills: '技能', toolsets: '工具集', xperts: 'Xpert', databases: '数据库', env: '环境', knowledgebases: '知识库', connectors: '连接器' }[resource]}资源。`
            : `No matching ${{ skills: 'skill', toolsets: 'toolset', xperts: 'Xpert', databases: 'database', env: 'environment', knowledgebases: 'knowledgebase', connectors: 'connector' }[resource]} resources were found.`,
    loadingResource: (resource) =>
        zh
            ? `正在加载${{ skills: '技能', toolsets: '工具集', xperts: 'Xpert', databases: '数据库', env: '环境', knowledgebases: '知识库', connectors: '连接器' }[resource]}`
            : `Loading ${{ skills: 'skills', toolsets: 'toolsets', xperts: 'Xperts', databases: 'databases', env: 'environments', knowledgebases: 'knowledgebases', connectors: 'connectors' }[resource]}`,
    selectResource: (resource) =>
        zh
            ? `选择一个${{ skills: '技能', toolsets: '工具集', xperts: 'Xpert', databases: '数据库', env: '环境', knowledgebases: '知识库', connectors: '连接器' }[resource]}资源`
            : `Select a ${copy(false).resourceLabel(resource)} resource`,
    selectResourceDescription: (resource) =>
        zh
            ? `从目录选择${{ skills: '技能', toolsets: '工具集', xperts: 'Xpert', databases: '数据库', env: '环境', knowledgebases: '知识库', connectors: '连接器' }[resource]}资源以查看检查结果、revision 与状态。`
            : `Choose a ${copy(false).resourceLabel(resource)} resource to inspect status, metadata, and revision details.`,
    status: (status) =>
        ({
            ready: 'Ready',
            ok: 'Ready',
            healthy: 'Healthy',
            success: 'Success',
            running: 'Running',
            pending: 'Pending',
            pending_auth: 'Pending authorization',
            needs_confirmation: 'Needs confirmation',
            conflict: 'Conflict',
            blocked: 'Blocked',
            failed: 'Failed',
            error: 'Error',
            unavailable: 'Unavailable',
            disconnected: 'Disconnected',
            unknown: 'Unknown',
            archived: 'Archived'
        })[status] ?? status,
    loadingDetail: zh ? '正在读取资源状态…' : 'Reading resource status…',
    loadingAdditionalStatus: zh ? '正在读取附加状态…' : 'Loading additional status…',
    review: zh ? '审阅' : 'Review',
    revision: 'Revision',
    statusLabel: zh ? '状态' : 'Status',
    current: zh ? '当前值' : 'Current',
    preview: zh ? '预览值' : 'Preview',
    access: zh ? '访问范围' : 'Access',
    workspaceContext: zh ? '当前 Workspace' : 'Workspace context',
    capabilityControlled: zh ? '由已启用能力控制' : 'Controlled by enabled capability',
    statusSummary: zh ? '状态摘要' : 'Status summary',
    currentResourceStatus: (resource) =>
        zh
            ? `${{ skills: '技能', toolsets: '工具集', xperts: 'Xpert', databases: '数据库', env: '环境', knowledgebases: '知识库', connectors: '连接器' }[resource]}状态`
            : `${copy(false).resourceLabel(resource)} status`,
    selectToInspect: zh ? '从目录选择资源以读取状态。' : 'Select a resource to inspect its status.',
    installPreview: zh ? '安装预览' : 'Install preview',
    bindingPreview: zh ? 'MCP 绑定预览' : 'MCP binding preview',
    selectToolsetBinding: zh ? '选择工具集并点击“绑定预览”。' : 'Select a toolset and choose Binding preview.',
    selectSkillPreview: zh ? '从目录选择一个技能以生成预览。' : 'Select a catalog skill to generate a preview.',
    selectResourceStatus: zh ? '从目录选择资源以读取状态。' : 'Select a resource to inspect its status.',
    noAssistantDraftChanged: zh ? '不会修改 Assistant 草稿。' : 'No Assistant draft was changed.',
    previewGenerated: zh ? '预览已生成。' : 'Preview generated.',
    currentResourceLoaded: zh ? '已读取当前资源状态。' : 'Current resource status loaded.',
    details: zh ? '详情' : 'Details',
    files: zh ? '文件' : 'Files',
    tools: zh ? '工具' : 'Tools',
    mcpCapabilities: zh ? 'MCP 能力' : 'MCP capabilities',
    revisionValidation: zh ? 'Revision 校验' : 'Revision validation',
    overview: zh ? '详情' : 'Overview',
    restrictedFileAccess: zh ? '受限文件读取' : 'Restricted file access',
    noReadableFiles: zh ? '没有可读取的文件。' : 'No readable files returned.',
    noTools: zh ? '没有返回工具。' : 'No tools returned.',
    additionalStatus: zh ? '附加状态' : 'Additional status',
    items: zh ? '项目数' : 'Items',
    type: zh ? '类型' : 'Type',
    state: zh ? '状态' : 'Status',
    schemas: zh ? 'Schema' : 'Schemas',
    tables: zh ? '表' : 'Tables',
    variables: zh ? '变量' : 'Variables',
    documents: zh ? '文档' : 'Documents',
    index: zh ? '索引' : 'Index',
    provider: zh ? '提供方' : 'Provider',
    nodes: zh ? '节点' : 'Nodes',
    createProject: zh ? '创建 Workspace 管理 Project' : 'Create workspace management Project',
    projectName: zh ? 'Project 名称' : 'Project name',
    descriptionOptional: zh ? '描述（可选）' : 'Description (optional)',
    cancel: zh ? '取消' : 'Cancel',
    creating: zh ? '创建中…' : 'Creating…',
    createAndBind: zh ? '创建并绑定' : 'Create and bind',
    workspaceUnboundDescription: (workspaceName) =>
        zh
            ? `Workspace「${workspaceName}」尚未绑定 Project。创建后才能使用此管理能力。`
            : `Workspace “${workspaceName}” has no management Project yet.`,
    label: (key) =>
        ({
            workspaceRequestFailed: zh ? '工作区请求失败' : 'Workspace request failed',
            currentRevision: zh ? '当前 revision' : 'Current revision',
            details: zh ? '详情' : 'Details',
            files: zh ? '文件' : 'Files',
            revision: 'Revision',
            skillInspection: zh ? '技能检查' : 'Skill inspection',
            version: zh ? '版本' : 'Version',
            fileCount: zh ? '文件数量' : 'Files',
            source: zh ? '来源' : 'Source',
            installationPreview: zh ? '安装预览' : 'Installation preview',
            expectedEffect: zh ? '预期效果' : 'Expected effect',
            previewRevision: zh ? '预览 revision' : 'Preview revision',
            skillDetailsLoading: zh ? '正在加载技能详情。' : 'Skill details are loading.',
            restrictedFileAccess: zh ? '受限文件读取' : 'Restricted file access',
            noReadableFiles: zh ? '没有可读取的文件。' : 'No readable files returned.',
            revisionValidation: zh ? 'Revision 校验' : 'Revision validation',
            discoverMcp: zh ? '读取 MCP 能力' : 'Discover MCP',
            bindingPreview: zh ? '绑定预览' : 'Binding preview',
            tools: zh ? '工具' : 'Tools',
            mcpCapabilities: zh ? 'MCP 能力' : 'MCP capabilities',
            toolsetInspection: zh ? '工具集检查' : 'Toolset inspection',
            toolCount: zh ? '工具数量' : 'Tools',
            category: zh ? '类别' : 'Category',
            type: zh ? '类型' : 'Type',
            toolInventory: zh ? '工具清单' : 'Tool inventory',
            noTools: zh ? '没有返回工具。' : 'No tools returned.',
            mcpServer: zh ? 'MCP Server' : 'MCP server',
            resources: zh ? '资源' : 'Resources',
            prompts: zh ? '提示' : 'Prompts',
            apps: zh ? '应用' : 'Apps',
            validation: zh ? '校验' : 'validation',
            graphDiff: zh ? '图差异预览' : 'Graph diff',
            readSchemas: zh ? '读取 Schema' : 'Read schemas',
            tableMetadata: zh ? '表元数据' : 'Table metadata',
            healthCheck: zh ? '健康检查' : 'Health check',
            defaultEnvironment: zh ? '默认环境' : 'Default environment',
            documentStatus: zh ? '文档状态' : 'Document status',
            indexStatus: zh ? '索引状态' : 'Index status',
            pluginResources: zh ? '插件资源' : 'Plugin resources',
            additionalStatus: zh ? '附加状态' : 'Additional status',
            status: zh ? '状态' : 'Status',
            items: zh ? '项目数' : 'Items',
            statusSummary: zh ? '状态摘要' : 'Status summary',
            resourceMetadataLoaded: zh ? '已读取资源元数据。' : 'Resource metadata has been loaded.',
            schemas: zh ? 'Schema' : 'Schemas',
            tables: zh ? '表' : 'Tables',
            variables: zh ? '变量' : 'Variables',
            documents: zh ? '文档' : 'Documents',
            index: zh ? '索引' : 'Index',
            provider: zh ? '提供方' : 'Provider',
            nodes: zh ? '节点' : 'Nodes',
            reviewChanges: zh ? '审阅变更' : 'Review changes',
            loadWorkspaceFailed: zh ? '加载工作区资源失败' : 'Failed to load workspace resources',
            databaseCatalogLoaded: zh
                ? '数据库已从目录加载，尚未执行连接健康检查。'
                : 'Database metadata is loaded from the catalog. Run a health check to verify the connection.',
            connectorNotBound: zh
                ? '当前 Workspace 尚未绑定此 Connector。'
                : 'This Connector is not bound to the current Workspace.',
            inspectSkillFailed: zh ? '检查技能失败' : 'Failed to inspect skill',
            readSkillFileFailed: zh ? '读取技能文件失败' : 'Failed to read skill file',
            mcpCapabilitiesFailed: zh ? '加载 MCP 能力失败' : 'Failed to load MCP capabilities',
            installPreviewFailed: zh ? '加载安装预览失败' : 'Failed to preview installation',
            bindingPreviewFailed: zh ? '加载 MCP 绑定预览失败' : 'Failed to preview MCP binding',
            resourceStatusFailed: zh ? '读取资源状态失败' : 'Failed to load resource status',
            resizeReview: zh ? '调整审阅面板宽度' : 'Resize review panel',
            resizeList: zh ? '调整资源列表宽度' : 'Resize resource list',
            installed: zh ? '已安装' : 'Installed',
            catalog: zh ? '目录' : 'Catalog',
            attention: zh ? '需处理' : 'Attention',
            all: zh ? '全部' : 'All',
            command: zh ? '命令' : 'Command',
            toolsCount: zh ? '个工具' : 'tools',
            ready: zh ? '已就绪' : 'Ready',
            previewStatus: zh ? '可预览' : 'Preview',
            variablesCount: zh ? '个变量' : 'variables',
            documentsCount: zh ? '篇文档' : 'documents',
            noInstalledSkills: zh ? '暂无已安装技能' : 'No installed skills',
            noCatalogSkills: zh ? '没有匹配的技能目录项' : 'No matching catalog entries',
            noAttentionSkills: zh ? '当前没有需要处理的技能' : 'No skills need attention',
            authorableAssistants: zh ? '可绑定 Assistant' : 'Authorable assistants',
            unboundProject: zh ? '未绑定项目' : 'Create management Project',
            bindingNeedsRepair: zh ? '绑定需要修复' : 'Binding needs repair',
            manageableWorkspacesLoadFailed: zh ? '无法加载可管理的 Workspace' : 'Failed to load manageable workspaces',
            chatkitProjectSwitchUnavailable: zh ? 'ChatKit 项目切换不可用' : 'ChatKit project switch was unavailable',
            chatkitProjectSwitchFailed: zh ? 'ChatKit 项目切换失败' : 'Failed to switch the ChatKit project',
            workspaceIdMissing: zh ? 'Workspace 标识缺失' : 'Workspace id is missing',
            repairBindingFailed: zh
                ? '修复 Workspace 管理 Project 绑定失败'
                : 'Failed to repair the workspace management Project binding',
            managementProjectIdMissing: zh ? '管理 Project 标识缺失' : 'Management Project id is missing',
            bindingNeedsRepairContact: zh
                ? '此 Workspace 的绑定需要修复，请联系管理员。'
                : 'This Workspace binding needs repair. Contact an administrator.',
            createManagementProjectFailed: zh
                ? '创建 Workspace 管理 Project 失败'
                : 'Failed to create the workspace management Project',
            selectToolset: zh ? '选择一个工具集' : 'Select a toolset',
            selectSkill: zh ? '选择一个技能' : 'Select a skill',
            selectToolsetDescription: zh
                ? '从目录选择工具集以查看工具、MCP 能力与 revision。'
                : 'Choose a toolset to inspect tools, MCP capabilities, and revision details.',
            fileRevisionDescription: zh
                ? '所有读取和预览操作都携带 expected revision。'
                : 'File reads and install previews include the expected revision.',
            discoverMcpDescription: zh
                ? '点击“读取 MCP 能力”获取实时能力。'
                : 'Select Discover MCP to load live capabilities.',
            mcpRevisionDescription: zh
                ? 'MCP 能力读取和绑定预览都会携带 expected revision。'
                : 'MCP capability reads and binding previews include the expected revision.'
        })[key] ?? key
})

const WorkbenchI18nContext = createContext<WorkbenchCopy>(copy(false))

export function WorkbenchI18nProvider({ locale, children }: { locale: string; children: ReactNode }) {
    const value = useMemo(() => copy(locale.startsWith('zh')), [locale])
    return <WorkbenchI18nContext.Provider value={value}>{children}</WorkbenchI18nContext.Provider>
}

export function useWorkbenchI18n() {
    return useContext(WorkbenchI18nContext)
}

export function getWorkbenchI18n(locale: string) {
    return copy(locale.startsWith('zh'))
}
