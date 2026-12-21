import { ForbiddenException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import { RequestContext, type IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { assertPublicXpertSessionConversationAccess } from '../authorization/assistant-conversation-access'
import { AssertChatConversationAccessQuery } from './queries/conversation-assert-access.query'

/**
 * Frozen by the host at graph compilation. userId identifies the execution account.
 * Use RequestContext.currentInitiator() for attribution and verify live access separately.
 */
export interface ConversationTurn {
    xpertId?: string
    projectId?: string | null
    /** True only for the primary entry of the interactive graph, excluding delegated runs. */
    isPrimaryAgent?: boolean
    conversationId: string
    threadId: string
    executionId: string
    /** Original user message ID. An approval resume may have no new input. */
    inputMessageId?: string
    tenantId: string
    organizationId?: string | null
    userId: string
    /** A delegated graph can also start a run. Check isPrimaryAgent for primary-only tools. */
    isStart: boolean
    leaderKey?: string
}

/** Host metadata shared by middleware in memory. JSON tool arguments cannot supply this symbol. */
export const CONVERSATION_TURN = Symbol('conversation-turn')

/** The turn is absent when the host cannot identify the conversation and execution. */
export interface ConversationMiddlewareContext {
    readonly [CONVERSATION_TURN]?: ConversationTurn
}

/**
 * Pairs the current middleware scope with its compiled turn. Keep these fields in sync
 * with matchesConversationTurn when adding a scope dimension.
 */
export type ConversationHost = ConversationMiddlewareContext &
    Pick<
        IAgentMiddlewareContext,
        | 'tenantId'
        | 'organizationId'
        | 'userId'
        | 'threadId'
        | 'conversationId'
        | 'executionId'
        | 'xpertId'
        | 'projectId'
        | 'inputMessageId'
    >

/**
 * Compare the tool execution ID and current scope with the compiled turn to detect stale calls.
 * A match still requires live permission and resource checks.
 */
export function matchesConversationTurn(host: ConversationHost, executionId: string): boolean {
    const turn = host[CONVERSATION_TURN]
    return (
        !!turn &&
        !!executionId &&
        turn.executionId === executionId &&
        host.executionId === executionId &&
        turn.inputMessageId === host.inputMessageId &&
        turn.threadId === host.threadId &&
        turn.conversationId === host.conversationId &&
        turn.xpertId === host.xpertId &&
        turn.tenantId === host.tenantId &&
        turn.userId === host.userId &&
        turn.organizationId === host.organizationId &&
        (turn.projectId ?? null) === (host.projectId ?? null)
    )
}

/**
 * Recheck the execution account, contribution rights and public session scope before writing to the conversation.
 */
export async function assertConversationTurnAccess(queries: Pick<QueryBus, 'execute'>, scope: ConversationTurn) {
    if (
        scope.userId !== RequestContext.currentUserId() ||
        scope.tenantId !== RequestContext.currentTenantId() ||
        (scope.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null)
    )
        throw new ForbiddenException('Conversation actor unavailable')
    const conversation = await queries.execute(
        new AssertChatConversationAccessQuery({ threadId: scope.threadId }, 'contribute')
    )
    if (conversation.id !== scope.conversationId) throw new ForbiddenException('Conversation unavailable')
    await assertPublicXpertSessionConversationAccess(conversation, queries)
}
