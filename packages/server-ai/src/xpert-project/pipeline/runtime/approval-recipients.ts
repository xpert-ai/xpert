import { Brackets, EntityManager, In, IsNull } from 'typeorm'
import { User, UserGroup, UserOrganization } from '@xpert-ai/server-core'
import { approvalProjectRoleSchema, UserType, type ApprovalProjectRole, type ApprovalRule } from '@xpert-ai/contracts'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectMembership } from '../../entities/project-membership.entity'

type ApprovalScope = { tenantId: string; organizationId?: string | null; projectId: string }

/** Intersect the assignment with current project privileges and active organization membership. */
export async function approvalRecipients(
    manager: EntityManager,
    scope: ApprovalScope,
    project: Pick<XpertProject, 'ownerId' | 'status'>,
    declaredRoles: readonly ApprovalProjectRole[] | undefined,
    rule?: ApprovalRule
): Promise<string[]> {
    const roles = approvalProjectRoleSchema
        .array()
        .max(3)
        .parse(declaredRoles ?? (rule ? ['owner', 'manager', 'editor'] : []))
    if (!roles.length || project.status === 'archived') return []
    const memberships = await manager.getRepository(XpertProjectMembership).findBy({
        tenantId: scope.tenantId,
        projectId: scope.projectId,
        organizationId: scope.organizationId ?? IsNull(),
        role: In(roles),
        removedAt: IsNull()
    })
    const eligible = new Set(memberships.map((row) => row.userId))
    if (roles.includes('owner') && project.ownerId) eligible.add(project.ownerId)
    if (!eligible.size) return []
    const users = manager
        .getRepository(User)
        .createQueryBuilder('u')
        .select('u.id', 'id')
        .where('u.id IN (:...eligible) AND u.tenantId = :tenantId AND u.isActive = true AND u.type = :type', {
            eligible: [...eligible],
            tenantId: scope.tenantId,
            type: UserType.USER
        })
    if (scope.organizationId) {
        const membership = manager
            .getRepository(UserOrganization)
            .createQueryBuilder('o')
            .select('1')
            .where(
                'o.userId = u.id AND o.tenantId = u.tenantId AND o.organizationId = :organizationId AND o.isActive = true'
            )
        users.andWhere(`EXISTS (${membership.getQuery()})`, { organizationId: scope.organizationId })
    }
    if (rule) {
        const ids = new Set(rule.userIds)
        for (const row of memberships)
            if (rule.projectRoles?.includes(row.role as ApprovalProjectRole)) ids.add(row.userId)
        if (project.ownerId && rule.projectRoles?.includes('owner')) ids.add(project.ownerId)
        users.andWhere(
            new Brackets((q) => {
                q.where('FALSE')
                if (ids.size) q.orWhere('u.id IN (:...assigned)', { assigned: [...ids] })
                if (scope.organizationId && rule.groupIds?.length) {
                    const group = manager
                        .getRepository(UserGroup)
                        .createQueryBuilder('g')
                        .innerJoin('g.members', 'member')
                        .select('1')
                        .where('member.id = u.id AND g.tenantId = u.tenantId AND g.organizationId = :organizationId')
                        .andWhere('g.managedBy IS NULL AND g.id IN (:...assignedGroups)')
                    q.orWhere(`EXISTS (${group.getQuery()})`, { assignedGroups: rule.groupIds })
                }
            })
        )
    }
    return (await users.getRawMany<{ id: string }>()).map((row) => row.id)
}
