import { BaseStore } from '@langchain/langgraph-checkpoint'
import {
    IXpert,
    IXpertAgentExecution,
    TChatOptions,
    TXpertChatInterruptPatch,
    TXpertChatResumeDecision,
    TXpertChatState
} from '@xpert-ai/contracts'
import { ICommand } from '@nestjs/cqrs'
import { Subscriber } from 'rxjs'
import { TXpertAgentRuntimeOptions } from '../agent'

export class XpertAgentInvokeCommand implements ICommand {
    static readonly type = '[Xpert Agent] Invoke'

    constructor(
        public readonly state: TXpertChatState,
        public readonly agentKeyOrName: string,
        public readonly xpert: Partial<IXpert>,
        public readonly options: TChatOptions &
            TXpertAgentRuntimeOptions & {
                // Langgraph thread id
                thread_id?: string
                // Use xpert's draft
                isDraft: boolean
                /**
                 * The id of root agent execution
                 * @deprecated use `executionId` in `TAgentRunnableConfigurable`
                 */
                rootExecutionId: string
                /**
                 * The instance of current agent execution.
                 * Do't save execution in ExecuteCommand, only update it's attributes
                 */
                execution: IXpertAgentExecution
                // The subscriber response to client
                subscriber: Subscriber<MessageEvent>
                /**
                 * Long-term memory store
                 */
                store: BaseStore

                /** Verified execution input boundary; never a pause/resume loop checkpoint. */
                retryInputCheckpointId?: string

                /** Display-only warning for this invocation's failed execution record. */
                onUnconfirmedToolResults?: (warning: string) => void

                resume?: {
                    decision: TXpertChatResumeDecision
                    patch?: TXpertChatInterruptPatch
                }

                /**
                 * Memory
                 */
            }
    ) {}
}
