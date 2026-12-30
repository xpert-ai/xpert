import { canResolveProjectMembership } from '../../authorization/project.policy'
import { AssistantPrincipalAccessService } from '../../xpert/assistant-principal/assistant-principal-access.service'
import { TXpertProjectAccessRole, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException, Inject, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { t } from 'i18next'
import { In, IsNull, Repository } from 'typeorm'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectMembership } from '../entities/project-membership.entity'
import { XpertProjectXpertBindingService } from './project-xpert-binding.service'
import { publicAssistantProjectQuery } from './project-list-query'

export type XpertProjectAccess = {
    project: XpertProject
    role: TXpertProjectAccessRole | 'assistant'
}

export type XpertProjectActorScope = {
    tenantId: string
    organizationId?: string | null
    userId: string
}

/** Owner identity is narrower than delegated configuration authority. */
export function canChangeProjectVisibility(project: XpertProject, publish: boolean) {
    const actor = RequestContext.currentUser()
    return (
        !RequestContext.currentApiPrincipal() &&
        actor?.type === UserType.USER &&
        !!actor.id &&
        actor.id === project.ownerId &&
        !!actor.tenantId &&
        actor.tenantId === project.tenantId &&
        !!project.organizationId &&
        project.organizationId === RequestContext.getOrganizationId() &&
        project.status !== 'archived' &&
        (!publish || project.status === 'active')
    )
}

@Injectable()
export class XpertProjectAccessService {
    constructor(
        @InjectRepository(XpertProject) private readonly projectRepository: Repository<XpertProject>,
        @InjectRepository(XpertProjectMembership)
        private readonly membershipRepository: Repository<XpertProjectMembership>,
        private readonly xpertBindingService: XpertProjectXpertBindingService,
        @Inject(AssistantPrincipalAccessService)
        private readonly principals: Pick<AssistantPrincipalAccessService, 'isPrincipal' | 'find'>
    ) {}

    /** Public link bootstrap. View reads separately recheck this binding and the published Assistant. */
    async findPublicAssistantProject(
        id: string,
        assistant: { id?: string; tenantId?: string; organizationId?: string | null }
    ) {
        const { id: assistantId, tenantId, organizationId } = assistant
        if (!assistantId || !tenantId || !organizationId) return null
        const project = await publicAssistantProjectQuery(this.projectRepository, {
            tenantId,
            organizationId,
            assistantId
        })
            .andWhere('project.id = :projectId', { projectId: id })
            .select(['project.id', 'project.name', 'project.ownerId'])
            .getOne()
        return project?.ownerId ? { id: project.id, name: project.name } : null
    }

    /** A visitor never acquires a membership. Resolve the current owner only for project storage access. */
    async findPublicProject(id: string, scope?: { tenantId: string; organizationId: string }) {
        if (!id || (scope && (!scope.tenantId || !scope.organizationId))) return null
        const project = await this.projectRepository.findOne({
            select: ['id', 'tenantId', 'organizationId', 'ownerId', 'settings'],
            where: {
                id,
                isPublic: true,
                status: 'active',
                ...(scope && { tenantId: scope.tenantId, organizationId: scope.organizationId })
            },
            loadEagerRelations: false
        })
        // This path issues and revalidates project-page credentials (including files and conversations).
        // Workbench-only projects are accessible exclusively through the linked public Assistant.
        if (!project?.tenantId || !project.organizationId || !project.ownerId || project.settings?.publicWorkbenchOnly)
            return null
        return {
            projectId: project.id,
            tenantId: project.tenantId,
            organizationId: project.organizationId,
            ownerId: project.ownerId
        }
    }

    async assertCanRead(projectId: string): Promise<XpertProjectAccess> {
        return this.resolveAccess(projectId)
    }

    /** Fresh catalog authorization in bounded batches; no identity or membership cache survives this call. */
    async readableProjects(projectIds: readonly string[]): Promise<XpertProjectAccess[]> {
        if (!canResolveProjectMembership() || !projectIds.length) return []
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        if (!tenantId || !userId) throw new ForbiddenException(t('server-ai:Error.ProjectNotAvailable'))
        const actor = { tenantId, organizationId, userId }
        const principal = await this.principals.isPrincipal(actor)
        const result: XpertProjectAccess[] = []
        const ids = [...new Set(projectIds)]
        for (let offset = 0; offset < ids.length; offset += 100) {
            const projects = await this.projectRepository.find({
                where: { id: In(ids.slice(offset, offset + 100)), tenantId, organizationId: organizationId ?? IsNull() }
            })
            if (principal) {
                if (!organizationId) continue
                for (const project of projects) {
                    if (await this.principals.find({ ...actor, organizationId }, { projectId: project.id }))
                        result.push({ project, role: 'assistant' })
                }
                continue
            }
            const memberIds = projects.filter((project) => project.ownerId !== userId).map(({ id }) => id)
            const memberships = memberIds.length
                ? await this.membershipRepository.find({
                      where: { projectId: In(memberIds), userId, tenantId, organizationId: organizationId ?? IsNull() }
                  })
                : []
            const roles = new Map(memberships.map((membership) => [membership.projectId, membership.role]))
            for (const project of projects) {
                const role = project.ownerId === userId ? 'owner' : roles.get(project.id)
                if (role) result.push({ project, role })
            }
        }
        return result
    }

    async assertCanPurge(projectId: string): Promise<XpertProjectAccess> {
        const access = await this.resolveAccess(projectId)
        if (access.role !== 'owner' || access.project.status !== 'archived') {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectPurgeOwnerRequired', {
                    defaultValue: 'Only the owner can permanently delete an archived Project.'
                })
            )
        }
        return access
    }

    async assertCanUse(projectId: string): Promise<XpertProjectAccess> {
        const access = await this.resolveAccess(projectId)
        if (access.project.status === 'archived') {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectArchived', { defaultValue: 'The requested Project is archived' })
            )
        }
        return access
    }

    async assertCanEdit(projectId: string): Promise<XpertProjectAccess> {
        const access = await this.resolveAccess(projectId)
        this.assertProjectWritable(access)
        if (!['owner', 'manager', 'editor', 'assistant'].includes(access.role)) {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectEditorRequired', { defaultValue: 'Project editor access is required' })
            )
        }
        return access
    }

    async assertCanManage(projectId: string): Promise<XpertProjectAccess> {
        const access = await this.resolveAccess(projectId)
        this.assertProjectWritable(access)
        if (!['owner', 'manager'].includes(access.role)) {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectManagerRequired', { defaultValue: 'Project manager access is required' })
            )
        }
        return access
    }

    async assertCanChangeVisibility(projectId: string, isPublic: boolean) {
        const actor = RequestContext.currentUser()
        if (RequestContext.currentApiPrincipal() || actor?.type !== UserType.USER || !actor.id)
            throw new ForbiddenException()
        const { project } = await this.assertIsOwner(projectId)
        if (!canChangeProjectVisibility(project, isPublic)) throw new ForbiddenException()
        // Include the verified ownership and scope in the same statement that changes visibility.
        return {
            id: projectId,
            tenantId: actor.tenantId,
            organizationId: project.organizationId,
            ownerId: actor.id,
            status: project.status
        }
    }

    async assertIsOwner(projectId: string): Promise<XpertProjectAccess> {
        const access = await this.resolveAccess(projectId)
        this.assertProjectWritable(access)
        if (access.role !== 'owner') {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectOwnerRequired', { defaultValue: 'Project owner access is required' })
            )
        }
        return access
    }

    async assertCanUseXpert(
        projectId: string,
        xpertId: string,
        actorScope?: XpertProjectActorScope
    ): Promise<XpertProjectAccess> {
        const access = await this.resolveAccess(projectId, ['xperts'], actorScope)
        if (access.project.status === 'archived') {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectArchived', { defaultValue: 'The requested Project is archived' })
            )
        }
        if (access.role === 'assistant') {
            const actor = actorScope ?? {
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId(),
                userId: RequestContext.currentUserId()
            }
            if (
                !actor.organizationId ||
                !(await this.principals.find(
                    { ...actor, organizationId: actor.organizationId },
                    { projectId, assistantId: xpertId }
                ))
            )
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        }
        const currentXpert = await this.xpertBindingService.resolveCurrentById(xpertId, {
            tenantId: actorScope ? actorScope.tenantId : RequestContext.currentTenantId(),
            organizationId: actorScope ? actorScope.organizationId : RequestContext.getOrganizationId()
        })
        if (!currentXpert || !this.xpertBindingService.contains(access.project, currentXpert)) {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectXpertRequired', { defaultValue: 'The Xpert is not part of this Project' })
            )
        }
        return access
    }

    async assertCanReadXpert(
        projectId: string,
        xpertId: string,
        actorScope?: XpertProjectActorScope
    ): Promise<XpertProjectAccess> {
        const access = await this.resolveAccess(projectId, ['xperts'], actorScope)
        if (access.role === 'assistant') {
            const actor = actorScope ?? {
                tenantId: RequestContext.currentTenantId(),
                organizationId: RequestContext.getOrganizationId(),
                userId: RequestContext.currentUserId()
            }
            if (
                !actor.organizationId ||
                !(await this.principals.find(
                    { ...actor, organizationId: actor.organizationId },
                    { projectId, assistantId: xpertId }
                ))
            )
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        }
        const currentXpert = await this.xpertBindingService.resolveCurrentById(xpertId, {
            tenantId: actorScope ? actorScope.tenantId : RequestContext.currentTenantId(),
            organizationId: actorScope ? actorScope.organizationId : RequestContext.getOrganizationId()
        })
        if (!currentXpert || !this.xpertBindingService.contains(access.project, currentXpert)) {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectXpertRequired', { defaultValue: 'The Xpert is not part of this Project' })
            )
        }
        return access
    }

    async assistantBoundProjects(
        actor: XpertProjectActorScope,
        projectIds: string[],
        assistantId: string
    ): Promise<Set<string>> {
        if (!canResolveProjectMembership() || !projectIds.length) return new Set()
        const assistant = await this.xpertBindingService.resolveCurrentById(assistantId, actor)
        if (!assistant) return new Set()
        const projects = await this.projectRepository.find({
            where: { id: In(projectIds), tenantId: actor.tenantId, organizationId: actor.organizationId ?? IsNull() },
            relations: ['xperts'],
            relationLoadStrategy: 'query',
            select: {
                id: true,
                xperts: { id: true, tenantId: true, organizationId: true, workspaceId: true, type: true, slug: true }
            }
        })
        return new Set(
            projects
                .filter((project) => this.xpertBindingService.contains(project, assistant))
                .map((project) => project.id)
        )
    }

    private async resolveAccess(
        projectId: string,
        relations: string[] = [],
        actorScope?: XpertProjectActorScope
    ): Promise<XpertProjectAccess> {
        // Public View grants cannot stand in for member access, including via an explicit actor override.
        if (!canResolveProjectMembership()) throw new ForbiddenException(t('server-ai:Error.ProjectNotAvailable'))
        const tenantId = actorScope ? actorScope.tenantId : RequestContext.currentTenantId()
        const organizationId = actorScope ? actorScope.organizationId : RequestContext.getOrganizationId()
        const userId = actorScope ? actorScope.userId : RequestContext.currentUserId()
        const project = await this.projectRepository.findOne({
            where: {
                id: projectId,
                tenantId,
                organizationId: organizationId ?? IsNull()
            },
            relations
        })
        if (!project) {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectNotAvailable', { defaultValue: 'The requested Project is not available' })
            )
        }
        if (await this.principals.isPrincipal({ tenantId, userId })) {
            if (!organizationId || !(await this.principals.find({ tenantId, organizationId, userId }, { projectId })))
                throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
            return { project, role: 'assistant' }
        }
        if (project.ownerId === userId) {
            return { project, role: 'owner' }
        }
        const membership = await this.membershipRepository.findOne({
            where: { projectId, userId, tenantId, organizationId: organizationId ?? IsNull() }
        })
        if (!membership) {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectMembershipRequired', { defaultValue: 'Project membership is required' })
            )
        }
        return { project, role: membership.role }
    }

    private assertProjectWritable(access: XpertProjectAccess) {
        if (access.project.status === 'archived') {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectArchived', { defaultValue: 'The requested Project is archived' })
            )
        }
    }
}
