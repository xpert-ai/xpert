// Permission applies only while the platform dispatches an approved project View read.
// Keep it off the member access, task mutation and plugin capability paths.
import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'

type ReadScope = Pick<XpertResolvedViewHostContext, 'tenantId' | 'organizationId' | 'userId'> & {
    projectId: string
    ownerId: string
    viewKey: string
    readActions: readonly string[]
}
const reads = new WeakMap<object, ReadScope>()

export async function withProjectViewRead<T>(scope: ReadScope, read: () => Promise<T>) {
    const principal = RequestContext.currentApiPrincipal()
    if (
        !principal ||
        principal.resourceScope?.kind !== 'project' ||
        principal.resourceScope.projectId !== scope.projectId ||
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

export function projectViewRead(projectId: string, viewKey: string) {
    const principal = RequestContext.currentApiPrincipal()
    if (!principal || principal.resourceScope?.kind !== 'project') return null
    const grant = reads.get(principal)
    if (
        !grant ||
        grant.projectId !== projectId ||
        grant.viewKey !== viewKey ||
        grant.tenantId !== RequestContext.currentTenantId() ||
        grant.organizationId !== RequestContext.getOrganizationId() ||
        grant.userId !== RequestContext.currentUserId()
    )
        throw new ForbiddenException()
    return grant
}
