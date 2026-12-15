import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { CommandBus, IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { AssistantBindingScope, AssistantCode, BosiEntryState, IUser } from '@xpert-ai/contracts'
import { AssistantBindingService } from '../../../assistant-binding.service'
import { PublishedXpertAccessService } from '../../../../xpert/published-access'

import { GetBosiEntryStateQuery } from '../get-entry-state.query'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveUserOrganizationAccessCommand } from '@xpert-ai/server-core'

@QueryHandler(GetBosiEntryStateQuery)
export class GetBosiEntryStateHandler implements IQueryHandler<GetBosiEntryStateQuery, BosiEntryState> {
    constructor(
        private readonly bindings: AssistantBindingService,
        private readonly published: PublishedXpertAccessService,
        private readonly commands: CommandBus
    ) {}

    async execute(): Promise<BosiEntryState> {
        const tenantId = RequestContext.currentTenantId(),
            organizationId = RequestContext.getOrganizationId(),
            userId = RequestContext.currentUserId()
        if (!tenantId || !organizationId || !userId || RequestContext.currentApiPrincipal()) return 'unavailable'
        const user = await this.commands.execute<ResolveUserOrganizationAccessCommand, IUser | null>(
            new ResolveUserOrganizationAccessCommand({ tenantId, organizationId, userId })
        )
        if (!user) return 'unavailable'
        const binding = await this.bindings.getBinding(AssistantCode.BOSI, AssistantBindingScope.USER)
        if (binding?.enabled === false) return 'unavailable'
        if (!binding?.assistantId) return binding?.desktopBootstrap ? 'in_progress' : 'not_started'
        try {
            await this.published.getAccessiblePublishedXpert(binding.assistantId)
            return 'completed'
        } catch (error) {
            if (error instanceof NotFoundException || error instanceof ForbiddenException) return 'unavailable'
            throw error
        }
    }
}
