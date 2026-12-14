const label = (en_US: string, zh_Hans: string) => ({ en_US, zh_Hans })

export const workspaceText = {
  workspace: label('Workspace', '工作空间'),
  overview: label('Overview', '概览'),
  create: label('Create', '创作'),
  integrate: label('Integrations', '接入'),
  shortcuts: label('Quick links', '快捷入口'),
  moreLinks: label('More', '更多'),
  environment: label('Environment', '环境'),
  settings: label('Workspace settings', '空间设置'),
  switchWorkspace: label('Switch workspace', '切换工作空间'),
  search: label('Search workspace resources', '搜索空间资源'),
  resume: label('Continue editing', '继续编辑'),
  resources: label('Workspace resources', '空间资源'),
  all: label('All types', '全部类型'),
  details: label('Resource details', '资源详情'),
  related: label('Related resources', '关联资源'),
  list: label('List', '列表'),
  graph: label('Graph', '关系图'),
  noLinks: label('No linked resources in this workspace', '当前空间暂无关联资源'),
  expand: label('Expand graph', '展开关系图'),
  collapse: label('Collapse graph', '收起关系图'),
  studio: label('Open in Studio', '在 Studio 中打开'),
  open: label('Open resource', '打开资源'),
  manage: label('Manage resources', '管理同类资源'),
  updated: label('Last updated', '最近更新'),
  creator: label('Created by', '创建者'),
  members: label('Manage members', '管理成员'),
  mine: label('Created by me', '我创建的'),
  shared: label('Organization', '组织共享'),
  tenant: label('Tenant', '租户共享'),
  private: label('Private', '私有'),
  partial: label('Some resources could not be loaded', '部分资源加载失败'),
  failed: label('Could not load details', '详情加载失败'),
  currentAssistants: label('Active', '当前助手'),
  addSkill: label('Add skill', '添加技能'),
  noEnvironment: label('No environments yet', '还没有环境'),
  newAssistant: label('New assistant', '新建助手'),
  noAssistants: label('No assistants yet', '还没有助手'),
  noKnowledge: label('No knowledge bases yet', '还没有知识库'),
  knowledgeHint: label(
    'Add documents, use a pipeline, or connect an external knowledge base.',
    '添加文档、从知识流水线创建，或接入已有的外部知识库。'
  ),
  noApiTools: label('No API tools yet', '还没有 API 工具'),
  apiHint: label('Turn an API into tools your assistants can call.', '将 API 封装为工具，供工作空间内的助手调用。'),
  noTables: label('No tables yet', '还没有数据表'),
  tables: label('Tables', '数据表'),
  noConnectors: label('No connectors available', '暂无可用连接器'),
  empty: label('No resources yet', '空间内暂无资源'),
  noResults: label('No matching resources', '没有匹配的资源'),
  clear: label('Clear filters', '清除筛选'),
  model: label('Main model', '主模型'),
  previous: label('Previous resources', '上一组资源'),
  next: label('Next resources', '下一组资源'),
  more: label('More actions', '更多操作'),
  draft: label('Draft', '草稿'),
  published: label('Published', '已发布')
}

export const sections = {
  xperts: { translationKey: 'XP.Xpert.Assistant', icon: 'huge-bot', label: label('Assistants', '助手') },
  knowledges: {
    translationKey: 'XP.Xpert.Knowledgebase',
    icon: 'huge-book-open',
    label: label('Knowledge bases', '知识库')
  },
  skills: { translationKey: 'XP.KEY_WORDS.Skills', icon: 'huge-pencil-ruler', label: label('Skills', '技能') },
  'prompt-workflows': {
    translationKey: 'XP.PromptWorkflow.ShortTitle',
    icon: 'huge-message',
    label: label('Prompts', '提示词')
  },
  builtin: { translationKey: 'XP.Xpert.BuiltinTool', icon: 'huge-apps', label: label('Built-in tools', '内置工具') },
  mcp: { translationKey: 'XP.Xpert.MCPAccess', icon: 'huge-route', label: label('MCP access', 'MCP 接入') },
  custom: { translationKey: 'XP.Xpert.APITool', icon: 'huge-link', label: label('API tools', 'API 工具') },
  connectors: { translationKey: 'XP.Xpert.Connectors', icon: 'huge-plug', label: label('Connectors', '连接器') },
  database: { translationKey: 'XP.KEY_WORDS.Database', icon: 'huge-database', label: label('Database', '数据库') }
} as const

export type ResourceSection = keyof typeof sections
const entry = (path: ResourceSection) => ({ path, ...sections[path] })
export const overview = {
  path: '',
  translationKey: 'XP.KEY_WORDS.OVERVIEW',
  icon: 'huge-home',
  label: workspaceText.overview
} as const
export const creation = [entry('xperts'), entry('knowledges'), entry('skills'), entry('prompt-workflows')]
export const tools = [entry('builtin'), entry('mcp'), entry('custom')]
export const connections = [entry('connectors'), entry('database')]
export const categories = [...creation, ...tools, ...connections]

export const library = {
  path: 'files',
  translationKey: 'XP.MENU.Library',
  icon: 'huge-folder',
  label: label('Resource library', '资源库')
} as const
export const workspaceGroups = [
  { title: null, entries: [overview] },
  { title: workspaceText.create, entries: [...creation, library] },
  { title: workspaceText.integrate, entries: [...tools, ...connections] }
]
