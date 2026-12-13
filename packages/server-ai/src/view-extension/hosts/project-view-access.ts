import {
    isProjectMemberRole,
    projectViewActions,
    viewActions
} from '../../xpert-project/services/project-action.policy'
import { AIPermissionsEnum, type XpertViewHostContext, type XpertViewHostAccessLevel } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { ViewHostPermissions, AuthorizationService } from '@xpert-ai/server-core'
import { ProjectMembership } from '../../authorization/project.policy'
import { ForbiddenException } from '@nestjs/common'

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
