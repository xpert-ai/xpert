import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { FileWorkspaceProjectionService } from '../../file-workspace-projection.service'
import { ResolveAttachmentWorkspacePathQuery } from '../resolve-attachment-workspace-path.query'

@QueryHandler(ResolveAttachmentWorkspacePathQuery)
export class ResolveAttachmentWorkspacePathHandler implements IQueryHandler<ResolveAttachmentWorkspacePathQuery> {
    constructor(private readonly workspaceProjection: FileWorkspaceProjectionService) {}

    execute(query: ResolveAttachmentWorkspacePathQuery) {
        return this.workspaceProjection.resolvePromptPath(query.file.asset, query.workArea)
    }
}
