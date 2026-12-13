import { ForbiddenException } from '@nestjs/common'
import { AGENT_WORKBENCH_SLOT, AIPermissionsEnum, PermissionsEnum, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { currentViewVisitor, type ViewHostResolutionOptions } from '@xpert-ai/server-core'

type ViewActorAccess = {
    publishedOnly: boolean
    allowDrafts: boolean
    allowProjects: boolean
    conversationOwnerId?: string
    allowedSlots?: readonly string[]
}

function assistantVisitor() {
    const visitor = currentViewVisitor()
    if (!visitor) return null
    const scope = visitor.resourceScope
    if (scope?.kind !== 'assistant' || !scope.xpertId?.trim()) throw new ForbiddenException()
    return { id: visitor.id, xpertId: scope.xpertId }
}

export function currentViewActorAccess(): ViewActorAccess {
    const principal = assistantVisitor()
    return principal
        ? {
              publishedOnly: true,
              allowDrafts: false,
              allowProjects: false,
              conversationOwnerId: principal.id,
              allowedSlots: [AGENT_WORKBENCH_SLOT]
          }
        : { publishedOnly: false, allowDrafts: true, allowProjects: true }
}

export function authorizeAgentViewHost(hostType: string, hostId: string, options?: ViewHostResolutionOptions) {
    const principal = assistantVisitor()
    if (
        principal &&
        (hostType !== 'agent' || principal.xpertId !== hostId || options?.isDraft || options?.runtimeScope?.projectId)
    )
        throw new ForbiddenException()
    return currentViewActorAccess()
}

export function assistantViewPermissions(canAuthor: boolean): string[] {
    const visitor = assistantVisitor()
    if (visitor) return [AIPermissionsEnum.CHAT_VIEW]
    const current = RequestContext.currentUser()
    return (current?.role?.rolePermissions ?? [])
        .filter(({ enabled }) => enabled)
        .map(({ permission }) => permission)
        .filter((permission) => permission && (permission !== AIPermissionsEnum.XPERT_EDIT || canAuthor))
        .filter(
            (permission) =>
                current?.type === UserType.USER ||
                ![PermissionsEnum.ALL_ORG_EDIT, PermissionsEnum.SUPER_ADMIN_EDIT].some((value) => value === permission)
        )
}
