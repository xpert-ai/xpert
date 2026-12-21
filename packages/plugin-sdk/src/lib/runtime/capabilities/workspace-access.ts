import { createRuntimeCapability } from '../../core/runtime-capability'
import type { OrganizationRuntimeActor } from '../actor'

export type WorkspaceRuntimeScope = { actor: OrganizationRuntimeActor; workspaceId: string }
export type WorkspaceRuntimeContext = WorkspaceRuntimeScope | { actor?: never; workspaceId?: never }

export interface WorkspaceHumanAccess {
  workspaceId: string
  canRead: boolean
  canEdit: boolean
  canManage: boolean
}

export interface WorkspaceMember {
  userId: string
  displayName: string
  email?: string
  role: /** Workspace owner. */ 'owner' | /** Explicit workspace member. */ 'member'
}

export interface WorkspaceAccessApi {
  current(input?: WorkspaceRuntimeContext): Promise<WorkspaceHumanAccess>
  assertEdit(input?: WorkspaceRuntimeContext): Promise<WorkspaceHumanAccess>
  assertManage(input?: WorkspaceRuntimeContext): Promise<WorkspaceHumanAccess>
  listMembers(input?: WorkspaceRuntimeContext & { page?: number; pageSize?: number }): Promise<{
    items: WorkspaceMember[]
    page: number
    pageSize: number
    hasMore: boolean
  }>
}

export const WorkspaceAccessRuntimeCapability = createRuntimeCapability<WorkspaceAccessApi>(
  'platform.workspace.access',
  {
    description: 'Resolve XpertWorkspace permissions and member list for platform and plugin operations.'
  }
)
