import { ForbiddenException } from '@nestjs/common'
import { type IApiPrincipal, type IChatConversation, SecretTokenBindingType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { type AuthorizationService, isPublicVisitorSession } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { AssistantRuntimeOperations as Operations } from './assistant-operations'

/** Public and enterprise credentials narrow the existing conversation ACL to the current owner. */
export function requiresConversationOwner(principal: IApiPrincipal | null | undefined) {
    return (
        isPublicVisitorSession(principal) ||
        (principal?.principalType === 'client_secret' &&
            principal.clientSecretBindingType === SecretTokenBindingType.ENTERPRISE_XPERT)
    )
}

/** Restricted sessions must identify a bound Assistant before looking up projects or conversations. */
export function getPublicXpertSessionAssistantId() {
    const principal = RequestContext.currentApiPrincipal()
    if (!requiresConversationOwner(principal)) return null

    const scope = principal?.resourceScope
    const assistantId = scope?.kind === 'assistant' ? scope.xpertId?.trim() : undefined
    if (!assistantId) throw new ForbiddenException(t('server-ai:Error.RestrictedAssistantBindingRequired'))
    return assistantId
}

/** Neither the visitor nor an explicitly delegated business user can be replaced by a technical account. */
export function canAdoptAssistantPrincipal(principal: IApiPrincipal | null | undefined) {
    return !isPublicVisitorSession(principal) && !principal?.requestedUserId
}

type Conversation = Pick<
    IChatConversation,
    'id' | 'threadId' | 'purpose' | 'projectId' | 'xpertId' | 'tenantId' | 'organizationId' | 'createdById'
>
export type AssistantConversationAccess = { conversation: Conversation; assistantId: string | undefined }
type Dependency =
    | { kind: 'environment' }
    | { kind: 'workspace' }
    | ({ kind: 'conversation' } & AssistantConversationAccess)

/** Only server-resolved facts are accepted by the non-HTTP branch of AssistantPolicy. */
export class AssistantRuntimeAccess {
    constructor(
        readonly userId: string,
        readonly tenantId: string,
        readonly dependency: Dependency
    ) {}
}

// A scoped credential can never fall through to the member ACL on an invalid binding or missing policy.
function runtimeTarget(authorization: AuthorizationService | undefined, dependency: Dependency) {
    const subject = RequestContext.currentApiPrincipal()
    if (!isPublicVisitorSession(subject)) return null
    if (!authorization || subject.resourceScope?.kind !== 'assistant') throw new ForbiddenException()
    const resource = subject.resourceScope
    const context = {
        organizationId: RequestContext.getOrganizationId() ?? null,
        access: new AssistantRuntimeAccess(RequestContext.currentUserId(), RequestContext.currentTenantId(), dependency)
    }
    return { authorization, target: { subject, resource, context } }
}

export async function assistantEnvironmentAccess(authorization: AuthorizationService | undefined) {
    const scope = runtimeTarget(authorization, { kind: 'environment' })
    if (!scope) return null
    const { target } = scope
    await scope.authorization.assertAllowed({ ...target, action: Operations.ReadEnvironment })
    return {
        assistantId: target.resource.xpertId,
        tenantId: target.subject.tenantId,
        organizationId: target.context.organizationId
    }
}

export async function assistantWorkspaceAccess(authorization: AuthorizationService | undefined) {
    const scope = runtimeTarget(authorization, { kind: 'workspace' })
    if (!scope) return null
    const { target } = scope
    const actions = await scope.authorization.evaluateMany({
        ...target,
        actions: [Operations.ReadWorkspace, Operations.RunInWorkspace]
    })
    return {
        assistantId: target.resource.xpertId,
        tenantId: target.subject.tenantId,
        organizationId: target.context.organizationId,
        canRead: actions[Operations.ReadWorkspace] === true,
        canRun: actions[Operations.RunInWorkspace] === true
    }
}

export async function authorizeSideChat(
    authorization: AuthorizationService | undefined,
    access: AssistantConversationAccess,
    action: typeof Operations.CopySideChat | typeof Operations.ManageSideChat
) {
    const scope = runtimeTarget(authorization, {
        kind: 'conversation',
        conversation: access.conversation,
        assistantId: access.assistantId
    })
    if (!scope) return null
    await scope.authorization.assertAllowed({ ...scope.target, action })
    return { userId: scope.target.subject.id }
}
