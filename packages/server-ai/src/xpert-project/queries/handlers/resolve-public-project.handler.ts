import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { ResolvePublicProjectQuery, type PublicProjectScope } from '../index'
import { XpertProjectAccessService } from '../../services/project-access.service'

@QueryHandler(ResolvePublicProjectQuery)
export class ResolvePublicProjectHandler implements IQueryHandler<ResolvePublicProjectQuery> {
    constructor(private readonly access: XpertProjectAccessService) {}

    async execute({
        projectId,
        tenantId,
        organizationId
    }: ResolvePublicProjectQuery): Promise<PublicProjectScope | null> {
        if (!organizationId) return null
        const project = await this.access.findPublicProject(projectId, { tenantId, organizationId })
        if (!project) return null
        return {
            tenantId: project.tenantId,
            organizationId: project.organizationId,
            projectId: project.projectId
        }
    }
}
