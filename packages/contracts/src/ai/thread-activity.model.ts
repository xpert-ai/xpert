import type { TMessageContentResourceCard } from './resource-card'

/** Terminal SSE error; status retains the HTTP retry/authorization semantics after headers are sent. */
export interface ThreadActivityError {
  version: 1
  status: number
  message: string
}

/** Complete durable discovery snapshot. Tokens are delivered only by the per-run stream. */
export interface ThreadActivitySnapshot {
  version: 1
  controlView?: import('./thread-control-view.schema').ThreadControlView
  threadId: string
  runs: Array<{
    id: string
    status: string
    updatedAt: string
    createdAt: string
    messageRevision: string
    messageCount?: number
  }>
  /** Authorized child execution summaries. Absence means this snapshot does not cover child executions. */
  agentRuns?: Omit<import('./xpert-agent-execution.model').TChatAgentRunSummary, 'inputs'>[]
  backgroundTasks?: BackgroundTaskSummary[]
  cards: TMessageContentResourceCard[]
}

/** A separately authorized Assistant Task attempt. IDs refer to its original job, never a child run. */
export interface BackgroundTaskSummary {
  id: string
  conversationId: string
  threadId: string
  title: string
  /** Static avatar of the Agent executing the job. */
  avatar?: import('../types').TAvatar
  attempt: number
  status: string
  createdAt: string
  updatedAt: string
  transcriptVersion: number
  sourceExecutionId?: string
  anchorMessageId?: string
  businessOutcome?: { status: string }
}
