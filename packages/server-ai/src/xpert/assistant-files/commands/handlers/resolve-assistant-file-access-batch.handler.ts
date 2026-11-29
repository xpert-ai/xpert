import { ForbiddenException } from '@nestjs/common'
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PublishedXpertAccessService } from '../../../published-xpert-access.service'
import { assistantFileAccessDenied, resolveFileAccess } from '../../assistant-file-access'
import { type AssistantFileAccess, ResolveAssistantFileAccessBatchCommand } from '../index'

@CommandHandler(ResolveAssistantFileAccessBatchCommand)
export class ResolveAssistantFileAccessBatchHandler implements ICommandHandler<ResolveAssistantFileAccessBatchCommand> {
    constructor(private readonly published: PublishedXpertAccessService) {}

    async execute(command: ResolveAssistantFileAccessBatchCommand) {
        const tenantId = RequestContext.currentTenantId()
        const userId = RequestContext.currentUserId()
        if (!tenantId || !userId) throw assistantFileAccessDenied()
        const access = new Map<string, AssistantFileAccess>()
        for (const xpert of await this.published.getAccessibleOrganizationFileXperts(command.assistantIds)) {
            try {
                access.set(xpert.id, resolveFileAccess(xpert, 'runtime', tenantId, userId))
            } catch (error) {
                if (!(error instanceof ForbiddenException)) throw error
            }
        }
        return access
    }
}
