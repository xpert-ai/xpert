// Runtime access requires a live grant on the published Assistant. Only trusted authoring calls may use a draft.
import { Inject } from '@nestjs/common'
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PublishedXpertAccessService } from '../../../published-xpert-access.service'
import { XpertService } from '../../../xpert.service'
import { assistantFileAccessDenied, resolveFileAccess } from '../../assistant-file-access'
import { type AssistantFileAccess, ResolveAssistantFileAccessCommand } from '../index'

@CommandHandler(ResolveAssistantFileAccessCommand)
export class ResolveAssistantFileAccessHandler implements ICommandHandler<ResolveAssistantFileAccessCommand> {
    constructor(
        @Inject(PublishedXpertAccessService)
        private readonly published: Pick<PublishedXpertAccessService, 'getAccessiblePublishedXpertForCurrentUser'>,
        @Inject(XpertService)
        private readonly xperts: Pick<XpertService, 'assertCanAuthorById' | 'findOneByIdWithinTenant'>
    ) {}

    async execute(command: ResolveAssistantFileAccessCommand): Promise<AssistantFileAccess> {
        const tenantId = RequestContext.currentTenantId()
        const userId = RequestContext.currentUserId()
        if (!tenantId || !userId) throw assistantFileAccessDenied()

        let xpert
        if (command.entry === 'authoring') {
            // Delegated credentials cannot select the Studio authority, including internal callers.
            if (RequestContext.currentApiPrincipal()) throw assistantFileAccessDenied()
            await this.xperts.assertCanAuthorById(command.assistantId)
            xpert = await this.xperts.findOneByIdWithinTenant(command.assistantId)
        } else {
            xpert = await this.published.getAccessiblePublishedXpertForCurrentUser(command.assistantId)
        }
        return resolveFileAccess(xpert, command.entry, tenantId, userId)
    }
}
