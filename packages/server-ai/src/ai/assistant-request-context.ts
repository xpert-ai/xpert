import {
    IApiPrincipal,
    IChatConversation,
    IXpert,
    isTenantSharedXpertWorkspace,
    RequestScopeLevel,
    SecretTokenBindingType
} from '@xpert-ai/contracts'
import { ForbiddenException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ChatConversationBindXpertCommand } from '../chat-conversation/commands/bind-xpert.command'
import { ChatConversationBindProjectCommand } from '../chat-conversation/commands/bind-project.command'
import { PublishedXpertAccessService, XpertPrincipalService } from '../xpert'
import { assertAssistantAudience } from './assistant-audience'

/**
 * Invariants: authorize the assistant before binding a conversation, preserve
 * consumer organization scope for tenant-shared assistants, and never rebind
 * an existing conversation to a different assistant.
 */

export async function resolveAssistantForRequest(
    assistantId: string,
    publishedXpertAccessService: Pick<PublishedXpertAccessService, 'getAccessiblePublishedXpert'>,
    xpertPrincipalService?: Pick<XpertPrincipalService, 'ensurePrincipalUser'>
) {
    const apiPrincipal = RequestContext.currentApiPrincipal() as IApiPrincipal | null
    // Published Assistant access must never replace an authenticated key's execution identity.
    const useAuthenticatedUser =
        apiPrincipal?.apiKey || apiPrincipal?.clientSecretBindingType === SecretTokenBindingType.USER_XPERT
    const delegatedUser = useAuthenticatedUser ? RequestContext.currentUser() : null
    if (useAuthenticatedUser && !delegatedUser?.id) throw new ForbiddenException()

    assertAssistantAudience(assistantId)

    const xpert = await publishedXpertAccessService.getAccessiblePublishedXpert(assistantId, {
        relations: ['user', 'createdBy', 'workspace']
    })

    if (
        apiPrincipal?.resourceScope?.kind === 'workspace' &&
        xpert.workspaceId !== apiPrincipal.resourceScope.workspaceId
    ) {
        throw new ForbiddenException('API key is not allowed to access this workspace assistant.')
    }

    if (delegatedUser) {
        return {
            ...xpert,
            user: delegatedUser,
            userId: delegatedUser.id
        }
    }

    if (xpertPrincipalService) {
        const principalUser = await xpertPrincipalService.ensurePrincipalUser(xpert)
        return {
            ...xpert,
            user: principalUser,
            userId: principalUser.id
        }
    }

    return xpert
}

export function applyAssistantScope(xpert: IXpert) {
    const keepConsumerOrganizationScope =
        !xpert.organizationId && RequestContext.isOrganizationScope() && isTenantSharedXpertWorkspace(xpert.workspace)

    if (!keepConsumerOrganizationScope) {
        applyAssistantScopeToCurrentRequest(xpert.organizationId ?? null)
    }
}

export async function assertConversationAssistantBinding(
    conversation: Pick<IChatConversation, 'xpertId'>,
    xpert: IXpert,
    publishedXpertAccessService: Pick<PublishedXpertAccessService, 'isPublishedXpertInFamily'>
) {
    if (!conversation.xpertId || conversation.xpertId === xpert.id) return

    if (!(await publishedXpertAccessService.isPublishedXpertInFamily(conversation.xpertId, xpert))) {
        throw new ForbiddenException()
    }
}

export async function bindConversationAssistantIfUnbound(
    commandBus: CommandBus,
    conversation: IChatConversation,
    xpert: IXpert,
    publishedXpertAccessService: Pick<PublishedXpertAccessService, 'isPublishedXpertInFamily'>
): Promise<IChatConversation> {
    await assertConversationAssistantBinding(conversation, xpert, publishedXpertAccessService)
    if (conversation.xpertId) {
        return conversation
    }

    const persisted = await commandBus.execute(new ChatConversationBindXpertCommand(conversation.id, xpert.id))
    await assertConversationAssistantBinding(persisted, xpert, publishedXpertAccessService)
    return persisted
}

/** Bind a conversation to the requested Project once and reject later scope changes. */
export async function bindConversationProjectIfUnbound(
    commandBus: CommandBus,
    conversation: IChatConversation,
    requestedProjectId?: string
): Promise<IChatConversation> {
    if (!requestedProjectId) {
        return conversation
    }
    // A persisted conversation is a Project security boundary. A route or
    // request may initialize that boundary once, but can never move it later.
    if (conversation.projectId && conversation.projectId !== requestedProjectId) {
        throw new ForbiddenException('The route Project does not match the conversation Project')
    }
    if (conversation.projectId) {
        return conversation
    }

    // The command performs a compare-and-set update so concurrent first sends
    // cannot bind the same conversation to different Projects.
    return commandBus.execute(new ChatConversationBindProjectCommand(conversation.id, requestedProjectId))
}

function applyAssistantScopeToCurrentRequest(organizationId?: string | null) {
    const request = RequestContext.currentRequest()

    if (!request?.headers) {
        return
    }

    if (organizationId) {
        request.headers['organization-id'] = organizationId
        request.headers['x-scope-level'] = RequestScopeLevel.ORGANIZATION
        return
    }

    delete request.headers['organization-id']
    request.headers['x-scope-level'] = RequestScopeLevel.TENANT
}
