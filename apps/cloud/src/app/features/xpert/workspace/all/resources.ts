import {
  SKILLS_MIDDLEWARE_NAME,
  WorkflowNodeTypeEnum,
  type IUser,
  type IXpert,
  type TAvatar
} from '@xpert-ai/contracts'
import { ResourceSection } from '../workspace-labels'

export interface WorkspaceResource {
  id: string
  section: ResourceSection
  name: string
  description?: string
  avatar?: TAvatar
  creator?: IUser
  creatorId?: string
  updatedAt?: Date
  tags?: string[]
  published?: boolean
  associatedXpertIds?: string[]
}

export function keyOf(resource: Pick<WorkspaceResource, 'section' | 'id'>) {
  return resource.section + ':' + resource.id
}

export function sortByUpdated(rows: WorkspaceResource[], descending = true) {
  const timestamp = (row: WorkspaceResource) => new Date(row.updatedAt ?? 0).getTime() || 0
  return [...rows].sort((a, b) => (descending ? -1 : 1) * (timestamp(a) - timestamp(b)))
}

export function filterResources(
  rows: WorkspaceResource[],
  filters: {
    section: ResourceSection | null
    text: string
    creatorId: string | null
    tags: string[]
  }
) {
  const text = filters.text?.trim().toLocaleLowerCase()
  return rows.filter(
    (row) =>
      (!filters.section || row.section === filters.section) &&
      (!filters.creatorId || row.creatorId === filters.creatorId) &&
      (!filters.tags.length || row.tags?.some((tag) => filters.tags.includes(tag))) &&
      (!text ||
        [row.name, row.description, ...(row.tags ?? [])].some((value) => value?.toLocaleLowerCase().includes(text)))
  )
}

// Resolve references against the visible catalog only. Never display titles from an embedded foreign team.
export function linkedResources(assistant: IXpert, catalog: WorkspaceResource[]) {
  const skills = new Set<string>()
  const tables = new Set<string>()
  const knowledge = new Set(assistant.knowledgebases?.map((item) => item.id))
  const tools = new Set(assistant.toolsets?.map((item) => item.id))
  const assistants = new Set(assistant.executors?.map((item) => item.id))
  const collectAgent = (agent: IXpert['agent']) => {
    agent?.knowledgebaseIds?.forEach((id) => knowledge.add(id))
    agent?.toolsetIds?.forEach((id) => tools.add(id))
  }
  collectAgent(assistant.agent)
  assistant.agents?.forEach(collectAgent)
  for (const node of assistant.draft?.nodes ?? assistant.graph?.nodes ?? []) {
    if (node.type === 'workflow' && node.entity) {
      const entity = node.entity
      if (
        entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
        'provider' in entity &&
        entity.provider === SKILLS_MIDDLEWARE_NAME &&
        'options' in entity
      ) {
        const options = entity.options
        if (options && typeof options === 'object' && 'skills' in options && Array.isArray(options.skills)) {
          for (const id of options.skills) if (typeof id === 'string') skills.add(id)
        }
      }
      if (
        [
          WorkflowNodeTypeEnum.DB_INSERT,
          WorkflowNodeTypeEnum.DB_QUERY,
          WorkflowNodeTypeEnum.DB_UPDATE,
          WorkflowNodeTypeEnum.DB_DELETE,
          WorkflowNodeTypeEnum.DB_SQL
        ].includes(entity.type) &&
        'tableId' in entity &&
        typeof entity.tableId === 'string'
      )
        tables.add(entity.tableId)
    }
    if (node.type === 'agent') collectAgent(node.entity)
    if (node.type === 'knowledge') knowledge.add(node.entity?.id)
    if (node.type === 'toolset') tools.add(node.entity?.id)
    if (node.type === 'xpert') assistants.add(node.entity?.id)
  }
  return catalog.filter((row) => {
    switch (row.section) {
      case 'xperts':
        return row.id !== assistant.id && assistants.has(row.id)
      case 'skills':
        return skills.has(row.id)
      case 'database':
        return tables.has(row.id)
      case 'knowledges':
        return knowledge.has(row.id)
      case 'builtin':
      case 'mcp':
      case 'custom':
        return tools.has(row.id)
      case 'prompt-workflows':
        return row.associatedXpertIds?.includes(assistant.id)
      default:
        return false
    }
  })
}
