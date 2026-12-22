import { Controller, Delete, ForbiddenException, Get, Header, HttpCode, Param, Post } from '@nestjs/common'
import { PermissionsEnum, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApiKeyBody, type ApiKeyOptions, ApiKeyService, Permissions, UUIDValidationPipe } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { IsNull } from 'typeorm'
import { XpertService } from '../xpert.service'
import { XpertPrincipalService } from './xpert-principal.service'

@Controller()
@Permissions(PermissionsEnum.CHANGE_ROLES_PERMISSIONS)
export class AssistantApiKeyController {
    constructor(
        private readonly assistants: XpertService,
        private readonly principals: XpertPrincipalService,
        private readonly apiKeys: ApiKeyService
    ) {}

    private async managedAssistant(id: string) {
        const assistantId = id.toLowerCase()
        const tenantId = RequestContext.currentTenantId()
        if (!tenantId) throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        await this.assistants.assertCanAuthorById(assistantId)

        const assistant = await this.assistants.repository.findOne({
            where: { id: assistantId, tenantId, organizationId: RequestContext.getOrganizationId() ?? IsNull() },
            select: { id: true, tenantId: true, organizationId: true, slug: true, userId: true, active: true },
            loadEagerRelations: false
        })
        if (!assistant || assistant.active === false)
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))

        return assistant
    }

    @Post(':id/api-keys')
    @Header('Cache-Control', 'no-store')
    async create(@Param('id', UUIDValidationPipe) id: string, @ApiKeyBody() options: ApiKeyOptions) {
        const assistant = await this.managedAssistant(id)
        const user = await this.principals.principalForApiKey(assistant)
        if (user?.type !== UserType.COMMUNICATION || (assistant.userId && assistant.userId !== user.id))
            throw new ForbiddenException()
        return this.apiKeys.create({
            ...options,
            userId: user.id,
            resourceScope: { kind: 'assistant', xpertId: assistant.id }
        })
    }

    @Get(':id/api-keys')
    @Header('Cache-Control', 'no-store')
    async list(@Param('id', UUIDValidationPipe) id: string) {
        const assistant = await this.managedAssistant(id)
        return this.apiKeys.list({ resourceScope: { kind: 'assistant', xpertId: assistant.id } })
    }

    @Delete(':id/api-keys/:keyId')
    @HttpCode(204)
    async revoke(@Param('id', UUIDValidationPipe) id: string, @Param('keyId', UUIDValidationPipe) keyId: string) {
        const assistant = await this.managedAssistant(id)
        await this.apiKeys.revoke({ resourceScope: { kind: 'assistant', xpertId: assistant.id } }, keyId)
    }
}
