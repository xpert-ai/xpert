import { ForbiddenException } from '@nestjs/common'
import { RequestContext, type ProjectHumanAccess } from '@xpert-ai/plugin-sdk'
import type { AuthorizationService } from '@xpert-ai/server-core'
import type { ProjectAction } from '../xpert-project/services/project-action.policy'
import type { XpertProjectActorScope } from '../xpert-project/services/project-access.service'
import type { pluginReadKey } from './project-plugin-reads'
import { ProjectMembership } from './project.policy'

/** The actor and membership must come from the same server-side ACL lookup. Workers have no HTTP principal. */
export async function projectMemberActions(
    authorization: Pick<AuthorizationService, 'evaluateMany'>,
    { actor, projectId }: { actor: XpertProjectActorScope; projectId: string },
    membership: ProjectMembership['access'],
    actions: readonly (ProjectAction | ReturnType<typeof pluginReadKey>)[]
) {
    const current = RequestContext.currentUser()
    if (
        current &&
        (current.id !== actor.userId ||
            current.tenantId !== actor.tenantId ||
            (RequestContext.getOrganizationId() ?? null) !== (actor.organizationId ?? null))
    )
        throw new ForbiddenException()
    return authorization.evaluateMany({
        subject: current ?? { id: actor.userId, tenantId: actor.tenantId },
        resource: { kind: 'project', projectId },
        actions,
        context: {
            organizationId: actor.organizationId ?? null,
            access: new ProjectMembership(actor.userId, membership)
        }
    })
}

export function projectRuntimeActions(
    authorization: Pick<AuthorizationService, 'evaluateMany'>,
    target: { actor: XpertProjectActorScope; projectId: string },
    access: ProjectHumanAccess,
    request: readonly ProjectAction[] | { command: 'task.update' }
) {
    return projectMemberActions(
        authorization,
        target,
        {
            role: access.role,
            command: 'command' in request ? request.command : undefined,
            project: {
                id: access.projectId,
                tenantId: target.actor.tenantId,
                organizationId: target.actor.organizationId ?? undefined,
                status: access.archived === false ? 'active' : 'archived'
            }
        },
        'command' in request ? [request.command] : request
    )
}
