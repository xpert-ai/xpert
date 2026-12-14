import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import type { XpertWorkspace } from '../../xpert-workspace/workspace.entity'

// A grant on a published assistant alone must not expose other services in its workspace.
export async function canSignInToMcp(access: XpertWorkspaceAccessService, workspace: XpertWorkspace) {
    if (
        !workspace.organizationId ||
        workspace.organizationId !== RequestContext.getOrganizationId() ||
        !RequestContext.currentUserId() ||
        RequestContext.currentUser()?.type === UserType.COMMUNICATION ||
        RequestContext.currentApiPrincipal()
    )
        return false
    const capabilities = await access.getCapabilities(workspace, { includePublishedRunAccess: false })
    return capabilities.canRun
}

export async function assertMcpMember(access: XpertWorkspaceAccessService, workspaceId: string) {
    const { workspace } = await access.assertCanRun(workspaceId)
    if (!(await canSignInToMcp(access, workspace))) throw new ForbiddenException()
}
