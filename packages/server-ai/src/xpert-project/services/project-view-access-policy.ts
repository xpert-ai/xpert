import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { CapabilityScope } from '../../shared/runtime/capability-binding-registry'
import { viewHostProjectId } from '../../shared/runtime/view-identity'

// A project grant is an authority boundary. A project selected in a general picker is not a grant.
export function delegatedProjectId(principal = RequestContext.currentApiPrincipal()) {
    if (
        principal?.principalType !== 'client_secret' ||
        principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
        principal.grantSource?.kind !== 'project'
    )
        return
    const id = principal.grantSource.projectId
    if (!id) throw new ForbiddenException()
    return id
}

// Only the interactive user of this Assistant may request a report through ChatKit.
// An authorization obtained through one project cannot grant a cross-project report.
export function assertInteractiveProjectSelection(scope: CapabilityScope, projectIds: readonly string[]) {
    const { userId, tenantId, organizationId, view } = scope.chain[0]
    const project = viewHostProjectId(scope)
    if (
        RequestContext.currentUserId() !== userId ||
        RequestContext.currentTenantId() !== tenantId ||
        (RequestContext.getOrganizationId() ?? null) !== (organizationId ?? null) ||
        !RequestContext.hasPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW) ||
        (project && projectIds.some((id) => id !== project))
    )
        throw new ForbiddenException()

    const principal = RequestContext.currentApiPrincipal()
    if (principal?.principalType !== 'client_secret') return
    const host = view?.context
    if (
        principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
        principal.type !== UserType.USER ||
        principal.id !== userId ||
        principal.requestedUserId !== userId ||
        principal.tenantId !== tenantId ||
        (principal.requestedOrganizationId ?? null) !== (organizationId ?? null) ||
        principal.resourceScope?.kind !== 'assistant' ||
        host?.hostType !== 'agent' ||
        !host.hostId ||
        principal.resourceScope.xpertId !== host.hostId
    )
        throw new ForbiddenException()

    const source = principal.grantSource
    if (source?.kind !== 'assistant' && source?.kind !== 'project') throw new ForbiddenException()
    const delegated = delegatedProjectId(principal)
    if (delegated && projectIds.some((id) => id !== delegated)) throw new ForbiddenException()
}
