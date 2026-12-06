import type { TXpertProjectTaskStatus, IXpertProjectTaskExecution } from './xpert-project.model'
import type { ProjectPipelineDefinition } from './project-pipeline/definition.schema'
import type { TAvatar } from '../types'
import type { ProjectTaskTypePresentation } from './project-task-type.model'

/** Stable logical work identity. Attempts and conversations never substitute for a task. */
export interface ProjectTaskNode {
  controlKind?: 'ordinary' | 'provider' | 'pipeline'
  pipelineInstanceId?: string | null
  /** Display title of the owning pipeline instance. Multiple instances may share a title. */
  pipelineInstanceTitle?: string
  /** Business stages of the owning pipeline nodes, scoped to this instance. A task may span stages. */
  pipelineStages?: ProjectPipelineDefinition['stages']
  /** Owning approval for display within a stage. Independent of the project's task hierarchy. */
  pipelineApprovalTaskId?: string
  pipelineDisposition?: 'active' | 'removed' | 'excluded' | 'superseded' | null
  id: string
  title: string
  status: TXpertProjectTaskStatus
  /** Measured completion percentage (0–100); null/omitted means unknown. Independent of status. */
  progress?: number | null
  kind: 'task' | 'summary' | 'milestone'
  /** Business classification, independent of hierarchy, status and assignee. */
  taskType?: string | null
  /** Resolved by the owning provider's registration; unknown types have no presentation. */
  presentation?: ProjectTaskTypePresentation | null
  /** Latest implementation executor; reviews do not replace it. */
  executor?: { provider: string; toolId?: string } | null
  parentTaskId: string | null
  predecessorIds: string[]
  providerKey: string | null
  sourceKey: string | null
  revision: number
  plannedStartAt: string | null
  plannedEndAt: string | null
  estimatedDurationMs: number | null
  actualStartAt: string | null
  actualEndAt: string | null
  diagnostic: string | null
  assigneeXpertId: string | null
  /** Display identity resolved by the platform, never inferred from a task title. */
  assigneeName?: string | null
  /** Assistant avatar resolved within the same authorized scope as its display name. */
  assigneeAvatar?: TAvatar | null
}

export interface ProjectTaskGraph {
  projectId: string
  projectTitle?: string
  /** Server-derived capability. Mutations must still authorize on the server. */
  canEditPlan?: boolean
  cursor: string
  tasks: ProjectTaskNode[]
  executions: Array<
    IXpertProjectTaskExecution & {
      /** Actual recorded executor, not the current task assignee. */ executorName?: string | null
      /** Direct delegated attempts owned by this Assistant execution, independent of its outcome. */
      delegations?: ProjectTaskDelegatedExecution[]
    }
  >
  /** Provider failures remain visible; a partial refresh must not look complete. */
  diagnostics: Array<{ providerKey: string; message: string }>
}

/** Recorded delegation identity and observation; never substitutes for business acceptance. */
export interface ProjectTaskDelegatedExecution extends Pick<
  IXpertProjectTaskExecution,
  | 'id'
  | 'taskId'
  | 'attempt'
  | 'createdAt'
  | 'status'
  | 'invocationId'
  | 'invocationStatus'
  | 'runtimeProvider'
  | 'runtimeToolId'
  | 'runtimeStartedAt'
  | 'runtimeCompletedAt'
  | 'error'
> {
  taskTitle: string
}

export interface ProjectTaskGraphChange {
  taskId: string
  expectedRevision: number
  parentTaskId?: string | null
  predecessorIds?: string[]
  plannedStartAt?: string | null
  plannedEndAt?: string | null
  estimatedDurationMs?: number | null
}

export type { ProjectTaskForecast } from './project-task-schedule'

export type ProjectTaskExecutionTarget =
  | ProjectTaskAssistantExecutionTarget
  | {
      kind: 'runtime_invocation'
      projectId: string
      taskId: string
      taskExecutionId: string
      invocationId: string
      codingInvocationId?: string
    }
export interface ProjectTaskAssistantExecutionTarget {
  kind?: 'assistant_execution'
  invocationId?: string
  codingInvocationId?: string
  projectId: string
  taskId: string
  taskExecutionId: string
  conversationId: string
  threadId: string
  agentExecutionId: string
  xpertId: string
}
