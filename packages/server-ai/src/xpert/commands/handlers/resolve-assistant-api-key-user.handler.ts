import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { ResolveAssistantApiKeyUserCommand } from '@xpert-ai/server-core'
import { IsNull } from 'typeorm'
import { XpertPrincipalService } from '../../assistant-principal/index'
import { XpertService } from '../../xpert.service'

@CommandHandler(ResolveAssistantApiKeyUserCommand)
export class ResolveAssistantApiKeyUserHandler implements ICommandHandler<ResolveAssistantApiKeyUserCommand> {
    constructor(
        private readonly assistants: XpertService,
        private readonly principals: XpertPrincipalService
    ) {}

    async execute({ input }: ResolveAssistantApiKeyUserCommand): Promise<string | null> {
        const { mode, assistantId, tenantId, organizationId } = input
        if (!assistantId || !tenantId) return null
        if (mode === 'issue') await this.assistants.assertCanAuthorById(assistantId)

        // Passport runs before a request principal exists. Null means tenant scope, never all organizations.
        const assistant = await this.assistants.repository.findOne({
            where: { id: assistantId, tenantId, organizationId: organizationId ?? IsNull() },
            select: { id: true, tenantId: true, organizationId: true, slug: true, userId: true, active: true },
            loadEagerRelations: false
        })
        if (!assistant || assistant.active === false) return null
        if (assistant.userId || mode !== 'issue') return assistant.userId ?? null
        return (await this.principals.ensurePrincipalUser(assistant)).id
    }
}
