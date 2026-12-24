import { NotFoundException } from '@nestjs/common'
import type { ProjectConfigurationOverview } from '@xpert-ai/contracts'
import { IsNull, type EntityManager } from 'typeorm'
import type { ConfigurationSummaryScope } from '../../../authorization/project-configuration-access'
import { redactSensitiveText } from '../../../shared/redact-sensitive-text'
import { XpertTask } from '../../../xpert-task/xpert-task.entity'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectMembership } from '../../entities/project-membership.entity'
import type { XpertProjectContentService } from '../../services/project-content.service'
import type { ProjectConfigurationService } from '../project-configuration.service'

// Never resolve member catalogs, project instructions, connector bindings, provider forms or task prompts here.
export async function configurationSummary(
    db: EntityManager,
    { projectId, tenantId, organizationId, ownerId, permissions }: ConfigurationSummaryScope,
    content: Pick<XpertProjectContentService, 'configurationSkills'>,
    configurations: Pick<ProjectConfigurationService, 'sharedTaskDuration'>
): Promise<ProjectConfigurationOverview> {
    const project = await db
        .createQueryBuilder(XpertProject, 'project')
        .leftJoin(
            'project.xperts',
            'expert',
            'expert.tenantId = project.tenantId AND expert.organizationId = project.organizationId'
        )
        .select([
            'project.id',
            'project.name',
            'project.isPublic',
            'project.status',
            'expert.id',
            'expert.name',
            'expert.title'
        ])
        .where({ id: projectId, tenantId, organizationId, ownerId, isPublic: true, status: 'active' })
        .getOne()
    if (!project) throw new NotFoundException()
    const where = { projectId, tenantId, organizationId }
    const [members, skills, tasks, duration] = await Promise.all([
        db.find(XpertProjectMembership, {
            where: { ...where, removedAt: IsNull() },
            select: ['role'],
            loadEagerRelations: false,
            order: { role: 'ASC' }
        }),
        content.configurationSkills(projectId),
        db.find(XpertTask, {
            where,
            select: ['name', 'status', 'schedule'],
            loadEagerRelations: false,
            order: { updatedAt: 'DESC' }
        }),
        configurations.sharedTaskDuration(projectId)
    ])
    const roles = ['owner' as const, ...members.map(({ role }) => role)]
    return {
        projectId,
        name: redactSensitiveText(project.name),
        isPublic: project.isPublic,
        status: project.status ?? 'active',
        userId: '',
        ...permissions,
        applicationManaged: false,
        instruction: '',
        effectiveMaxDurationSeconds: duration,
        tenantMaxDurationSeconds: 0,
        experts: (project.xperts ?? []).map(({ name, title }, i) => ({
            id: String(i),
            name: redactSensitiveText(title || name)
        })),
        members: roles.map((role, i) => ({ id: String(i), name: '', role })),
        skills: skills.map(({ name, enabled }, i) => ({ id: String(i), name: redactSensitiveText(name), enabled })),
        automations: tasks.map(({ name, status, schedule }, i) => ({
            id: String(i),
            name: redactSensitiveText(name),
            status: status ?? '',
            schedule: schedule && /^[\d*?/, -]+$/.test(schedule) ? schedule : ''
        })),
        automationTotal: tasks.length
    }
}
