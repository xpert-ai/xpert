import { ForbiddenException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { type IUser } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AuthorizationService, isPublicVisitorSession } from '@xpert-ai/server-core'
import { Repository } from 'typeorm'
import { ProjectAssistantRuntimeAccess, ProjectOperations } from './project.policy'
import { XpertProject } from '../xpert-project/entities/project.entity'
import { XpertProjectAccessService, type XpertProjectAccess } from '../xpert-project/services/project-access.service'

/**
 * Resolves and authorizes the project scope used by Assistant runtime discovery.
 * Identity-specific rules stay here and the resource decision remains in ProjectPolicy.
 */
@Injectable()
export class ProjectAssistantRuntimeAuthorizationService {
    constructor(
        private readonly authorization: AuthorizationService,
        private readonly projectAccess: XpertProjectAccessService,
        @InjectRepository(XpertProject) private readonly projects: Repository<XpertProject>
    ) {}

    async assertAllowed(projectId: string, assistantId: string): Promise<XpertProjectAccess> {
        const subject = this.resolveSubject()
        if (!subject?.id || !subject.tenantId) throw new ForbiddenException()

        const access = await this.resolveAccess(projectId, assistantId)
        await this.authorization.assertAllowed({
            subject,
            resource: { kind: 'project', projectId },
            action: ProjectOperations.UseAssistantRuntime,
            context: {
                organizationId: RequestContext.getOrganizationId() ?? null,
                access: new ProjectAssistantRuntimeAccess(
                    subject.id,
                    assistantId,
                    access.project,
                    isPublicVisitorSession(subject) ? 'visitor' : access.role
                )
            }
        })
        return access
    }

    /**
     * Return the public Projects that a published Assistant may expose in its
     * restricted Workbench context. Public visitor sessions cannot use the
     * normal human membership directory, so this is deliberately limited to
     * active public Projects linked to the same Assistant and organization.
     */
    async listPublicProjects(
        assistantId: string
    ): Promise<Array<Pick<XpertProject, 'id' | 'name' | 'applicationKey' | 'projectTypeKey'>>> {
        const principal = RequestContext.currentApiPrincipal()
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (
            !principal?.id ||
            !tenantId ||
            !organizationId ||
            principal.tenantId !== tenantId ||
            principal.requestedOrganizationId !== organizationId ||
            !isPublicVisitorSession(RequestContext.currentApiPrincipal()) ||
            principal.resourceScope?.kind !== 'assistant' ||
            principal.resourceScope.xpertId !== assistantId
        )
            throw new ForbiddenException()

        return this.projects
            .createQueryBuilder('project')
            .innerJoin('project.xperts', 'linkedXpert', 'linkedXpert.id = :assistantId', { assistantId })
            .where('project.tenantId = :tenantId', { tenantId })
            .andWhere('project.organizationId = :organizationId', { organizationId })
            .andWhere('project.isPublic = :isPublic', { isPublic: true })
            .andWhere("project.status = 'active'")
            .select(['project.id', 'project.name', 'project.applicationKey', 'project.projectTypeKey'])
            .orderBy('project.name', 'ASC')
            .getMany()
    }

    private resolveSubject(): IUser | null {
        const principal = RequestContext.currentApiPrincipal()
        return isPublicVisitorSession(principal) ? principal : (RequestContext.currentUser() ?? principal)
    }

    private async resolveAccess(projectId: string, assistantId: string): Promise<XpertProjectAccess> {
        if (!isPublicVisitorSession(RequestContext.currentApiPrincipal())) {
            return this.projectAccess.assertCanUseXpert(projectId, assistantId)
        }

        const principal = RequestContext.currentApiPrincipal()
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (
            !principal ||
            !tenantId ||
            !organizationId ||
            principal.tenantId !== tenantId ||
            principal.requestedOrganizationId !== organizationId ||
            principal.resourceScope?.kind !== 'assistant' ||
            principal.resourceScope.xpertId !== assistantId
        )
            throw new ForbiddenException()

        const project = await this.projects
            .createQueryBuilder('project')
            .innerJoin('project.xperts', 'linkedXpert', 'linkedXpert.id = :assistantId', { assistantId })
            .where('project.id = :projectId', { projectId })
            .andWhere('project.tenantId = :tenantId', { tenantId })
            .andWhere('project.organizationId = :organizationId', { organizationId })
            .andWhere('project.isPublic = :isPublic', { isPublic: true })
            .andWhere("project.status = 'active'")
            .getOne()
        if (!project) throw new ForbiddenException()
        return { project, role: 'assistant' }
    }
}
