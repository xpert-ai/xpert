import { NotFoundException } from '@nestjs/common'
import { In, type Repository } from 'typeorm'
import type { XpertProject } from '../entities/project.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectActivity } from '../entities/project-activity.entity'
import { XpertProjectAutomation } from '../entities/project-automation.entity'
import type { authorizedVisitorAccess } from '../../authorization/project.policy'

// Never load private relations and then try to redact a member overview.
export async function projectOverviewSummary(
    repository: Repository<XpertProject>,
    projectId: string,
    tenantId: string,
    organizationId: string,
    views: Awaited<ReturnType<typeof authorizedVisitorAccess>>['views']
) {
    const where = { id: projectId, tenantId, organizationId, isPublic: true, status: 'active' } as const
    const project = await repository
        .createQueryBuilder('project')
        .leftJoin('project.xperts', 'expert')
        .select([
            'project.id',
            'project.name',
            'project.description',
            'project.status',
            'project.updatedAt',
            'project.projectTypeKey',
            'project.projectTypeSnapshot',
            'expert.id',
            'expert.name',
            'expert.title',
            'expert.description',
            'expert.avatar'
        ])
        .where(where)
        .andWhere('project.ownerId IS NOT NULL')
        .getOne()
    if (!project) throw new NotFoundException()
    const scope = { projectId, tenantId, organizationId }
    const db = repository.manager
    const [taskTotal, automationTotal, activities] = await Promise.all([
        db.count(XpertProjectTask, { where: scope }),
        db.count(XpertProjectAutomation, { where: scope }),
        db.find(XpertProjectActivity, {
            where: { ...scope, type: In(['project.created', 'project.updated']) },
            select: ['id', 'summary', 'createdAt'],
            order: { createdAt: 'DESC' },
            take: 10,
            loadEagerRelations: false
        })
    ])
    const { id, name, description, status, updatedAt, projectTypeKey, projectTypeSnapshot, xperts } = project
    return {
        project: {
            id,
            name,
            description,
            status,
            updatedAt,
            projectTypeKey,
            projectTypeSnapshot: { title: projectTypeSnapshot?.title },
            xperts: xperts?.map(({ id, name, title, description, avatar }) => ({
                id,
                name,
                title,
                description,
                avatar
            }))
        },
        tasks: { items: [], total: taskTotal },
        automations: { items: [], total: automationTotal },
        activities,
        plans: [],
        assets: [],
        views
    }
}
