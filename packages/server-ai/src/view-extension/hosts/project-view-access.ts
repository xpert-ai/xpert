import {
    isProjectMemberRole,
    projectViewActions,
    viewActions
} from '../../xpert-project/services/project-action.policy'
import { AIPermissionsEnum, type XpertViewHostContext, type XpertViewHostAccessLevel } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type {
    ViewAuthorization,
    ViewHostAccess,
    ViewHostPermissions,
    AuthorizationService
} from '@xpert-ai/server-core'
import { configurationHostState } from '../../authorization/project-configuration-access'
import { authorizedVisitorAccess, ProjectMembership } from '../../authorization/project.policy'
import { ForbiddenException } from '@nestjs/common'
import { withProjectViewRead } from '../../xpert-project/services/project-view-read-access'
import type { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'

export async function resolveProjectViewAccess(
    context: XpertViewHostContext,
    authorization: ViewAuthorization | undefined,
    findPublicProject: XpertProjectAccessService['findPublicProject'],
    policy: Pick<AuthorizationService, 'evaluateMany'>
): Promise<ViewHostAccess> {
    if (!authorization) return { mode: 'standard' }
    const principal = RequestContext.currentApiPrincipal()
    if (
        context.hostType !== 'project' ||
        !context.organizationId ||
        authorization.permission !== AIPermissionsEnum.XPERT_PROJECT_VIEW ||
        authorization.resourceId !== context.hostId ||
        principal?.resourceScope?.kind !== 'project' ||
        principal.resourceScope.projectId !== context.hostId ||
        authorization.role !== 'visitor'
    )
        return { mode: 'denied' }

    const { views } = await authorizedVisitorAccess(policy, context.hostId)
    const { hostId: projectId, tenantId, organizationId, userId } = context
    return {
        mode: 'restricted',
        hostState: configurationHostState(views),
        views,
        async withRead(viewKey, invoke) {
            const view = views.find((view) => view.viewKey === viewKey)
            if (!view) throw new ForbiddenException()
            const row = await findPublicProject(projectId, { tenantId, organizationId })
            if (
                !row?.ownerId ||
                row.projectId !== projectId ||
                row.organizationId !== organizationId ||
                row.tenantId !== tenantId
            )
                throw new ForbiddenException()
            return withProjectViewRead(
                {
                    projectId,
                    tenantId,
                    organizationId,
                    userId,
                    viewKey,
                    ownerId: row.ownerId,
                    readActions: view.readActions
                },
                invoke
            )
        }
    }
}

// Only resolved member contexts reach this hook. Both a Project and an Assistant may host the same View.
export async function projectHostPermissions(
    context: XpertViewHostContext,
    policy: Pick<AuthorizationService, 'evaluateMany'>
): Promise<ViewHostPermissions | undefined> {
    const scope = context.runtimeScope
    if (!scope?.projectId) return
    const { projectId, project, projectAccess: access } = scope
    const status = project?.status
    const subject = RequestContext.currentUser()
    if (
        !access?.canRead ||
        !isProjectMemberRole(access.role) ||
        project?.id !== projectId ||
        (status !== 'active' && status !== 'archived' && status !== 'deprecated') ||
        !subject ||
        subject.id !== context.userId ||
        subject.tenantId !== context.tenantId ||
        (RequestContext.getOrganizationId() ?? null) !== (context.organizationId ?? null)
    )
        throw new ForbiddenException()
    const membership = new ProjectMembership(context.userId, {
        role: access.role,
        project: {
            id: projectId,
            status,
            tenantId: context.tenantId,
            organizationId: context.organizationId ?? undefined
        }
    })
    const allowed = await policy.evaluateMany({
        subject,
        resource: { kind: 'project', projectId },
        actions: viewActions,
        context: { organizationId: context.organizationId ?? null, access: membership }
    })
    const levels: XpertViewHostAccessLevel[] = ['read']
    if (access.canEdit) levels.push('edit')
    if (access.canManage) levels.push('manage')
    return {
        levels,
        scopeKey: projectId,
        activatesResource: (manifest) => manifest.activation?.projectResource === true,
        cacheKey: JSON.stringify([access, allowed]),
        allows(viewKey, actionKey) {
            const view = projectViewActions.find((view) => view.viewKey === viewKey)
            if (!view) return true
            if (!allowed[view.read]) return false
            const action = actionKey && view.operations.get(actionKey)
            return !action || allowed[action] === true
        }
    }
}
