import { Controller, Delete, ForbiddenException, Get, Header, HttpCode, Param, Post } from '@nestjs/common'
import { PermissionsEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApiKeyBody, type ApiKeyOptions, ApiKeyService, Permissions, UUIDValidationPipe } from '@xpert-ai/server-core'
import { XpertWorkspaceAccessService } from './workspace-access.service'

@Controller()
@Permissions(PermissionsEnum.CHANGE_ROLES_PERMISSIONS)
export class WorkspaceApiKeyController {
    constructor(
        private readonly resources: XpertWorkspaceAccessService,
        private readonly apiKeys: ApiKeyService
    ) {}

    private async scope(id: string) {
        const { workspace: target } = await this.resources.assertCanManage(id)
        if (
            target.tenantId !== RequestContext.currentTenantId() ||
            (target.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null)
        )
            throw new ForbiddenException()
        return { kind: 'workspace', workspaceId: target.id } as const
    }

    @Post(':id/api-keys')
    @Header('Cache-Control', 'no-store')
    async create(@Param('id', UUIDValidationPipe) id: string, @ApiKeyBody() options: ApiKeyOptions) {
        const resourceScope = await this.scope(id)
        return this.apiKeys.create({ ...options, userId: RequestContext.currentUserId(), resourceScope })
    }

    @Get(':id/api-keys')
    @Header('Cache-Control', 'no-store')
    async list(@Param('id', UUIDValidationPipe) id: string) {
        return this.apiKeys.list({ resourceScope: await this.scope(id) })
    }

    @Delete(':id/api-keys/:keyId')
    @HttpCode(204)
    async revoke(@Param('id', UUIDValidationPipe) id: string, @Param('keyId', UUIDValidationPipe) keyId: string) {
        await this.apiKeys.revoke({ resourceScope: await this.scope(id) }, keyId)
    }
}
