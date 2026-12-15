import type { IXpertAgent } from '@xpert-ai/contracts'
import type { XpertAgentSubgraphCommand } from './commands/subgraph.command'
import type { ConversationTurn } from '../chat-conversation/conversation-turn'

/** Derive the narrow inputs below from the host command so changes to its execution fields surface here. */
type Options = XpertAgentSubgraphCommand['options']

/**
 * Decide once at graph compilation which agent may host primary-only tools.
 * Pass isWorker(command) even when the worker reuses the primary agent key and starts a fresh graph.
 */
export function isPrimaryAgentRun(
    options: Pick<Options, 'isStart' | 'leaderKey' | 'executionDefinition'>,
    agent: Pick<IXpertAgent, 'key' | 'team' | 'options'>,
    worker: boolean
) {
    return (
        !!options.isStart &&
        !worker &&
        !options.leaderKey &&
        !options.executionDefinition &&
        !!agent.team &&
        !agent.options?.hidden &&
        (!agent.team.agent?.key || agent.team.agent.key === agent.key)
    )
}

/**
 * Freeze the resolved execution scope for middleware. Incomplete conversation runs return undefined.
 * Pass the result of isPrimaryAgentRun so workers retain their scope without gaining primary privileges.
 */
export function createConversationTurn(
    options: Pick<Options, 'isStart' | 'leaderKey' | 'inputMessageId'> & {
        execution: Pick<Options['execution'], 'id'>
    },
    scope: Pick<
        ConversationTurn,
        'tenantId' | 'organizationId' | 'userId' | 'conversationId' | 'threadId' | 'xpertId' | 'projectId'
    >,
    primary: boolean
): ConversationTurn | undefined {
    const { conversationId, threadId, tenantId, userId, organizationId, xpertId, projectId } = scope
    if (!conversationId || !threadId || !options.execution.id || !userId || !tenantId) return
    return Object.freeze({
        conversationId,
        threadId,
        tenantId,
        userId,
        organizationId,
        xpertId,
        projectId,
        executionId: options.execution.id,
        inputMessageId: options.inputMessageId,
        isStart: options.isStart,
        leaderKey: options.leaderKey,
        isPrimaryAgent: primary
    })
}
