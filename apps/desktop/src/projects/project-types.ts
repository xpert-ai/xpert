import type { Bot } from '../types'

export interface ProjectScope {
  projectId: string
  organizationId: string
}
export interface ProjectTask {
  id: string
  name: string
  title?: string | null
  description?: string | null
  status: string
  priority?: string | null
  assigneeXpertId?: string | null
  dueDate?: string | null
  progress?: number | null
  steps: { description: string; status: string }[]
}
export interface ProjectConversation {
  id: string
  projectId: string
  threadId?: string | null
  xpertId?: string | null
  title?: string | null
  updatedAt?: string | null
}
export interface ProjectPageData {
  defaultAssistantId: string | null
  project: { id: string; name: string; description?: string | null; status?: string | null }
  access: { role: string; capabilities: { canRead: boolean; canEdit: boolean; canManage: boolean; canUse: boolean } }
  experts: Bot[]
  taskTotal: number
  tasks: ProjectTask[]
  conversationTotal: number
  automationTotal: number
  activities: { id: string; summary: string; createdAt?: string | null }[]
}
