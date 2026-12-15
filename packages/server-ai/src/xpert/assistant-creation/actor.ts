import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { isInteractiveRequestInitiator } from '@xpert-ai/server-core'
import {
    CONVERSATION_TURN,
    matchesConversationTurn,
    type ConversationHost
} from '../../chat-conversation/conversation-turn'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { createHash } from 'node:crypto'

/**
 * Scope of a persistent creation request. Receipts use this identity across retries.
 * Resolve permissions from the current request each time the tools run.
 */
export type Origin = {
    tenantId: string
    organizationId: string
    userId: string
    /** ID of the assistant invoking the tool. The new assistant receives its own ID after installation. */
    creator: string
    /** Thread that owns the receipt, shared by all turns in that conversation. */
    thread: string
}

/** Gate tool registration on the primary graph entry. Call authorizeCreation when a tool runs to verify the caller. */
export function isCreationRoot(ctx: ConversationHost) {
    const turn = ctx[CONVERSATION_TURN]
    return !!turn?.isPrimaryAgent && turn.isStart && !turn.leaderKey
}

/**
 * Require both editing and installation rights on the current account. Recheck after switching execution identity.
 */
export function assertCreationPermissions() {
    if (
        !RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, false) ||
        !RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL, false)
    )
        throw new ForbiddenException('Author and install permissions are required.')
}

/**
 * Authorize a creation tool call for the current user and primary turn outside a project.
 * A delegated session must be a user credential bound to the calling assistant itself.
 * @param executionId ID from the running tool configuration, independent of the compiled turn.
 * @returns The verified origin used to scope installation receipts and retries.
 * @throws ForbiddenException if the caller, execution scope or current permissions fail validation.
 */
export function authorizeCreation(ctx: ConversationHost, executionId: string): Origin {
    const actor = RequestContext.currentInitiator()
    const principal = RequestContext.currentApiPrincipal()
    const direct =
        actor?.authenticationType === 'user' ||
        (actor?.authenticationType === 'client_secret' &&
            actor.grantSource?.kind === 'assistant' &&
            principal?.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
            principal.resourceScope?.kind === 'assistant' &&
            principal.resourceScope.xpertId === ctx.xpertId)
    if (
        !actor ||
        !direct ||
        !isInteractiveRequestInitiator(actor) ||
        !isCreationRoot(ctx) ||
        !matchesConversationTurn(ctx, executionId) ||
        !ctx.xpertId ||
        !ctx.threadId ||
        ctx.projectId ||
        !actor.organizationId ||
        !actor.userId ||
        actor.tenantId !== ctx.tenantId ||
        actor.organizationId !== ctx.organizationId ||
        actor.userId !== ctx.userId
    )
        throw new ForbiddenException(
            'Open this Assistant in its signed-in workspace without a project to create assistants.'
        )
    assertCreationPermissions()
    return {
        tenantId: actor.tenantId,
        organizationId: actor.organizationId,
        userId: actor.userId,
        creator: ctx.xpertId,
        thread: ctx.threadId
    }
}

/**
 * Group installation receipts by user, organization, tenant, creator and thread.
 * Changing the field order or hash format requires a migration for existing receipt lookups.
 */
export function sourcePrefix({ creator, thread, userId, tenantId, organizationId }: Origin) {
    return (
        'assistant.' +
        createHash('sha256')
            .update(JSON.stringify([tenantId, organizationId, userId, creator, thread]))
            .digest('hex')
            .slice(0, 40) +
        '.'
    )
}

/**
 * Identify one requested assistant across retries and approval resumes.
 * @param message Original user message ID. Keep it even when a retry gets a different execution ID.
 * @param item Stable one-based position within that message. Reuse it on retry and increment it for each new assistant.
 */
export function installationKey(origin: Origin, message: string, item: number) {
    if (!message) throw new ForbiddenException()
    return (
        sourcePrefix(origin) +
        createHash('sha256')
            .update(JSON.stringify([message, item]))
            .digest('hex')
    )
}
