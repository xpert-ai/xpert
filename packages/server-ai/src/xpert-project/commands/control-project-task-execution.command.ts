import { Command } from '@nestjs/cqrs'
import type { AgentInvocation } from '@xpert-ai/plugin-sdk'

export type ProjectTaskExecutionControlAction =
    /** Request termination of the selected execution; settlement requires runtime evidence. */
    | 'cancel'
    /** Retry eligible result notifications without replaying execution or consumed results. */
    | 'retry-result-delivery'

export type ProjectTaskExecutionControlReceipt =
    | {
          action: 'cancel'
          invocationId: string
          status: AgentInvocation['status']
          controlEvidence?: AgentInvocation['controlEvidence']
      }
    | { action: 'retry-result-delivery'; invocationId: string; outcome: 'retry-requested' }

/** Control one owned Project execution under edit authorization, independently of business acceptance. */
export class ControlProjectTaskExecutionCommand extends Command<ProjectTaskExecutionControlReceipt> {
    constructor(
        readonly projectId: string,
        readonly taskId: string,
        readonly executionId: string,
        readonly action: ProjectTaskExecutionControlAction
    ) {
        super()
    }
}
