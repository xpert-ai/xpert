import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ListAssistantProjectsQuery } from '../list-assistant-projects.query'

@QueryHandler(ListAssistantProjectsQuery)
export class ListAssistantProjectsHandler implements IQueryHandler<ListAssistantProjectsQuery> {
    constructor(private readonly access: ProjectAccessRuntimeService) {}

    async execute({ actor, assistantId, projectId }: ListAssistantProjectsQuery) {
        if (!actor.organizationId) return []
        const projects = await this.access.listReadable({
            actor,
            filter: { assistantId },
            projectIds: projectId ? [projectId] : undefined
        })
        return projects.flatMap(({ projectId: id, name, role, archived }) =>
            archived || role === 'assistant' ? [] : [{ id, name: name || id, role }]
        )
    }
}
