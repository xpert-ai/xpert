import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import type { XpertWorkspace } from '../../xpert-workspace/workspace.entity'

// A grant on a published assistant alone must not expose other services in its workspace.
export async function getMcpMemberCapabilities(
    access: XpertWorkspaceAccessService,
    workspace: XpertWorkspace,
    discoveryAssistantId?: string
) {
    const userId = RequestContext.currentUserId()
    if (
        !workspace.organizationId ||
        workspace.organizationId !== RequestContext.getOrganizationId() ||
        !userId ||
        RequestContext.currentUser()?.type === UserType.COMMUNICATION
    )
        return null
    const principal = RequestContext.currentApiPrincipal()
    if (principal) {
        // Only discovery and its read-only OAuth status check supply the trusted runtime Assistant.
        // An Assistant-scoped run grant by itself is not workspace membership.
        if (
            !discoveryAssistantId ||
            principal.principalType !== 'client_secret' ||
            principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
            principal.resourceScope?.kind !== 'assistant' ||
            principal.resourceScope.xpertId !== discoveryAssistantId ||
            principal.type !== UserType.USER ||
            principal.isActive === false ||
            principal.requestedUserId !== userId ||
            principal.tenantId !== workspace.tenantId ||
            principal.requestedOrganizationId !== workspace.organizationId ||
            !principal.clientSecretExpiresAt ||
            !(new Date(principal.clientSecretExpiresAt).getTime() > Date.now())
        )
            return null
    }
    const capabilities = await access.getCapabilities(workspace, {
        includePublishedRunAccess: false,
        ...(principal && { excludeUserAssistantGrant: true })
    })
    return capabilities.canRun ? capabilities : null
}

export async function canSignInToMcp(access: XpertWorkspaceAccessService, workspace: XpertWorkspace) {
    return !!(await getMcpMemberCapabilities(access, workspace))
}

export async function assertMcpMember(
    access: XpertWorkspaceAccessService,
    workspaceId: string,
    discoveryAssistantId?: string
) {
    const { workspace } = await access.assertCanRun(workspaceId)
    if (!(await getMcpMemberCapabilities(access, workspace, discoveryAssistantId))) throw new ForbiddenException()
}
