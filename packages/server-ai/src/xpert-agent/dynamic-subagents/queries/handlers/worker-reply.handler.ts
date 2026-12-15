import { WorkerReplyQuery } from '../index'
import { QueryHandler } from '@nestjs/cqrs'
import { AIMessage, ToolMessage } from '@langchain/core/messages'
import { interrupt } from '@langchain/langgraph'
import { TaskControlStore } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { decryptSecret, encryptSecret } from '@xpert-ai/server-core'
import { environment } from '@xpert-ai/server-config'
import { AgentInvocationStore, type StoredAgentInvocation } from '../../../../agent-invocation/invocation-store'
import { XpertAgentExecution } from '../../../../xpert-agent-execution/agent-execution.entity'
import { runtimeExecutionOrigin } from '../../../../handoff/runtime-messaging/runtime-execution-origin'
import { RuntimeMessageAccessService } from '../../../../handoff/runtime-messaging/runtime-message-access.service'
import { runtimeMessageError } from '../../../../handoff/runtime-messaging/runtime-message.errors'
import { isBackgroundWorker } from '../../background-strategy'

// A host-initiated read is a new tool call. It cannot reuse the original spawn receipt or turn executor text into instructions.
export function resultMessages(id: string, content: string) {
    const name = 'read_agent_result'
    const call = 'read_' + id.replace(/-/g, '')
    return [
        new AIMessage({ id: call, content: '', tool_calls: [{ name, id: call, args: { invocationId: id } }] }),
        new ToolMessage({ id: 'result_' + id, tool_call_id: call, name, content })
    ]
}

@QueryHandler(WorkerReplyQuery)
export class WorkerReplyHandler {
    constructor(
        private readonly db: DataSource,
        private readonly access: RuntimeMessageAccessService,
        private readonly store: AgentInvocationStore,
        private readonly tasks: TaskControlStore
    ) {}
    async execute({ executionId, owner, revision }: WorkerReplyQuery) {
        const { userId, tenantId, organizationId, threadId, agentKey, xpertId, conversationId } = owner
        const execution = await this.db.manager.findOneBy(XpertAgentExecution, {
            id: executionId,
            createdById: userId,
            tenantId,
            organizationId,
            threadId,
            agentKey,
            xpertId
        })
        if (!execution || execution.parentId) return []
        // An execution upsert may have replaced metadata. The durable, actor-scoped claim is authoritative.
        let origin = await runtimeExecutionOrigin(this.db.manager, execution, owner)
        if (!origin) {
            // A human resume can own a new execution ID. Only the previous input claim on the
            // same logical task may be resumed, never a final result from an older attempt.
            const task = await this.tasks.execution(executionId)
            if (task?.currentExecutionId !== executionId || task.attempts.length < 2) return []
            const previous = await this.db.manager.findOneBy(XpertAgentExecution, {
                id: task.attempts.at(-2),
                createdById: userId,
                tenantId,
                organizationId,
                threadId,
                agentKey,
                xpertId
            })
            if (!previous) return []
            origin = await runtimeExecutionOrigin(this.db.manager, previous, owner)
            if (origin?.inbox.event.kind !== 'input_request') return []
        }
        if (origin.inbox.phase !== 'started') return []
        const { event, invocationId: id } = origin.inbox
        return this.access.withReply(id, origin.inbox, async ({ invocation, dispatch }) => {
            if (!isBackgroundWorker(invocation)) return []
            if (dispatch.replyTo.conversationId !== conversationId || invocation.request.target.revision !== revision)
                throw runtimeMessageError('Access')
            if (event.kind === 'result' && invocation.status === event.status) {
                return resultMessages(
                    id,
                    invocation.status === 'succeeded'
                        ? invocation.result?.text || 'No answer'
                        : JSON.stringify({ status: invocation.status, error: invocation.error })
                )
            }
            if (event.kind !== 'input_request') throw runtimeMessageError('Invalid')
            const record = await this.store.read(id, invocation.scope)
            if (!record || record.providerSource.kind !== 'builtin') throw runtimeMessageError('Access')
            return this.resume(record, event.interactionId)
        })
    }
    private async resume(record: StoredAgentInvocation, interactionId: string) {
        const { invocation, providerSource } = record
        const { id, handle } = invocation
        // A retry after the answer was committed must not ask again or launch a second worker.
        if (invocation.status !== 'waiting' || invocation.interaction?.id !== interactionId) return []
        const question = handle?.metadata?.question
        if (typeof question !== 'string') throw runtimeMessageError('Invalid')
        const key = environment.secretsEncryptionKey
        const answer = interrupt(JSON.parse(decryptSecret(question, key)))
        if (answer === undefined) throw runtimeMessageError('Invalid')
        const ok = await this.store.replace(
            {
                providerSource,
                invocation: {
                    ...invocation,
                    status: 'running',
                    interaction: undefined,
                    revision: invocation.revision + 1,
                    updatedAt: new Date().toISOString(),
                    handle: {
                        ...handle,
                        metadata: {
                            job: handle.metadata.job,
                            phase: 'ready',
                            answer: encryptSecret(JSON.stringify(answer), key)
                        }
                    }
                }
            },
            invocation.revision
        )
        if (!ok) throw runtimeMessageError('Invalid')
        return resultMessages(id, JSON.stringify({ status: 'resumed', invocationId: id }))
    }
}
