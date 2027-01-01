// Permission applies only while the platform dispatches an approved project View read.
// A document selector is bound to one dispatched operation, never to the whole View.
import { ForbiddenException } from '@nestjs/common'
import { isPublicVisitorSession } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'

export type ProjectReadAudience = Pick<XpertResolvedViewHostContext, 'tenantId' | 'organizationId' | 'userId'> & {
    projectId: string
    ownerId: string
    assistantId?: string
}
type ReadScope = ProjectReadAudience & {
    viewKey: string
    readActions: readonly string[]
    actionKey?: string
    document?: { resourceId: string; systemPlugin: string; sourceProvider: string; modelKey: string }
}
const reads = new WeakMap<object, ReadScope>()

export async function withProjectViewRead<T>(scope: ReadScope, read: () => Promise<T>) {
    const principal = RequestContext.currentApiPrincipal()
    if (
        !principal ||
        !matchesAudience(principal, scope) ||
        principal.id !== scope.userId ||
        principal.tenantId !== scope.tenantId ||
        principal.requestedOrganizationId !== scope.organizationId ||
        reads.has(principal)
    )
        throw new ForbiddenException()
    reads.set(principal, scope)
    try {
        return await read()
    } finally {
        reads.delete(principal)
    }
}

function matchesAudience(
    principal: NonNullable<ReturnType<typeof RequestContext.currentApiPrincipal>>,
    scope: ReadScope
) {
    const resource = principal.resourceScope
    return scope.assistantId
        ? isPublicVisitorSession(principal) && resource?.kind === 'assistant' && resource.xpertId === scope.assistantId
        : resource?.kind === 'project' && resource.projectId === scope.projectId
}

function activeRead(projectId: string) {
    const principal = RequestContext.currentApiPrincipal()
    if (!principal || (principal.resourceScope?.kind !== 'project' && !isPublicVisitorSession(principal))) return null
    const grant = reads.get(principal)
    if (
        !grant ||
        !matchesAudience(principal, grant) ||
        grant.projectId !== projectId ||
        grant.tenantId !== RequestContext.currentTenantId() ||
        grant.organizationId !== RequestContext.getOrganizationId() ||
        grant.userId !== RequestContext.currentUserId()
    )
        throw new ForbiddenException()
    return grant
}

export function projectViewRead(projectId: string, viewKey?: string) {
    const grant = activeRead(projectId)
    if (grant && viewKey && grant.viewKey !== viewKey) throw new ForbiddenException()
    return grant
}

/**
 * Reads the active project View grant and requires an approved dispatch action.
 *
 * Public View reads must enter through a declared action. The action key is
 * checked against the grant captured by the dispatcher, so downstream services
 * do not invent or hardcode plugin-specific action names. A missing grant
 * returns `null` so ordinary member authorization can continue.
 */
export function projectViewReadAction(projectId: string, viewKey?: string) {
    const grant = projectViewRead(projectId, viewKey)
    if (grant && (!grant.actionKey || !grant.readActions.includes(grant.actionKey))) throw new ForbiddenException()
    return grant
}

/** Only an approved Action can read the one committed document selected by its original input. */
export function projectDocumentRead(projectId: string, resourceId: string) {
    const grant = activeRead(projectId)
    if (!grant) return null
    if (!grant.actionKey || !grant.readActions.includes(grant.actionKey) || grant.document?.resourceId !== resourceId)
        throw new ForbiddenException()
    return {
        tenantId: grant.tenantId,
        organizationId: grant.organizationId,
        userId: grant.userId,
        systemPlugin: grant.document.systemPlugin,
        sourceProvider: grant.document.sourceProvider,
        modelKey: grant.document.modelKey
    }
}
