import { ForbiddenException } from '@nestjs/common'
import type { ProjectConfigurationOverview, ProjectConfigurationSection } from '@xpert-ai/contracts'
import { RequestContext, type ProjectConfigurationScope } from '@xpert-ai/plugin-sdk'
import type { AuthorizationService } from '@xpert-ai/server-core'
import { configurationOperations, type ConfigurationWrite } from '../xpert-project/services/project-action.policy'
import type { XpertProjectAccess } from '../xpert-project/services/project-access.service'
import { projectViewRead } from '../xpert-project/services/project-view-read-access'
import { toProjectViewAccess } from '../xpert-project/services/project-view-access'
import { configuration } from '../xpert-project/views/project-views'
import { ProjectMembership } from './project.policy'

type ConfigurationPermissions = Pick<ProjectConfigurationOverview, 'canEdit' | 'canManage' | 'isOwner'>

const summaryAccess = {
    sections: ['experts', 'members', 'skills', 'automations'] satisfies ProjectConfigurationSection[],
    permissions: { canEdit: false, canManage: false, isOwner: false } satisfies ConfigurationPermissions
}

/** Display only. The capability independently requires a bound read grant for this exact View. */
export function configurationHostState(views: readonly { viewKey: string }[]) {
    return views.some((view) => view.viewKey === configuration.viewKey)
        ? { projectConfigurationSections: [...summaryAccess.sections] }
        : undefined
}

export function configurationSummaryScope({ projectId, assistantId, actor }: ProjectConfigurationScope) {
    const grant = projectViewRead(projectId, configuration.viewKey)
    if (!grant) return null
    if (
        assistantId !== undefined ||
        !grant.organizationId ||
        grant.userId !== actor?.userId ||
        grant.organizationId !== actor.organizationId ||
        grant.tenantId !== actor.tenantId
    )
        throw new ForbiddenException()
    return {
        projectId,
        tenantId: grant.tenantId,
        organizationId: grant.organizationId,
        ownerId: grant.ownerId,
        permissions: { ...summaryAccess.permissions }
    }
}

export type ConfigurationSummaryScope = NonNullable<ReturnType<typeof configurationSummaryScope>>

/** Reauthorize capability calls even outside a View. A dynamic rule may narrow, never expand, the project ACL. */
export async function configurationMemberPermissions(
    authorization: Pick<AuthorizationService, 'evaluateMany'>,
    scope: ProjectConfigurationScope,
    access: XpertProjectAccess,
    write?: ConfigurationWrite
): Promise<ConfigurationPermissions> {
    const subject = RequestContext.currentUser()
    if (!subject || subject.id !== scope.actor.userId || subject.tenantId !== scope.actor.tenantId) {
        throw new ForbiddenException()
    }
    const allowed = await authorization.evaluateMany({
        subject,
        resource: { kind: 'project', projectId: scope.projectId },
        actions: ['project.configuration.read', 'project.configuration.update'],
        context: {
            organizationId: scope.actor.organizationId ?? null,
            access: new ProjectMembership(subject.id, access)
        }
    })
    if (!allowed['project.configuration.read']) throw new ForbiddenException()
    const capabilities = toProjectViewAccess(access.role, access.project.status)
    const canEdit = capabilities.canEdit && allowed['project.configuration.update'] === true
    if (write) {
        const action = configurationOperations.get(write)
        if (!action || !allowed[action] || !canEdit) throw new ForbiddenException()
    }
    return {
        canEdit,
        canManage: canEdit && capabilities.canManage,
        isOwner: canEdit && capabilities.role === 'owner'
    }
}
