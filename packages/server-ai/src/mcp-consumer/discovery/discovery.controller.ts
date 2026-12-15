import { McpAccessActions } from './access-actions'
import { Controller, Get, Header, Post, NotFoundException, Param, ParseUUIDPipe, Query } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Permissions } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { Xpert } from '../../xpert/xpert.entity'
import { McpDiscoveryQuery, mcpTarget } from './discovery.query'

// Browser routes take only a server-issued card reference. URLs, bindings and authorization stay server-owned.
@Controller('mcp-consumer/discovery')
export class McpDiscoveryController {
    constructor(
        @InjectRepository(XpertToolset) private readonly toolsets: Repository<XpertToolset>,
        private readonly queries: QueryBus,
        private readonly cards: McpAccessActions
    ) {}

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Post(':assistantId/cards/:id/:nonce/launch')
    @Header('Cache-Control', 'no-store')
    launch(
        @Param('assistantId', ParseUUIDPipe) assistant: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('nonce', ParseUUIDPipe) nonce: string
    ) {
        return this.cards.browser(assistant, id, nonce, false)
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Post(':assistantId/cards/:id/:nonce/return')
    @Header('Cache-Control', 'no-store')
    returned(
        @Param('assistantId', ParseUUIDPipe) assistant: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('nonce', ParseUUIDPipe) nonce: string
    ) {
        return this.cards.browser(assistant, id, nonce, true)
    }

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get(':assistantId/action')
    @Header('Cache-Control', 'no-store')
    async action(@Param('assistantId', ParseUUIDPipe) xpertId: string, @Query('target') target: string) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        if (!tenantId || !organizationId || !userId || !mcpTarget.safeParse(target).success)
            throw new NotFoundException()
        const assistant = await this.toolsets.manager.findOne(Xpert, {
            where: { id: xpertId, tenantId, organizationId },
            select: { id: true, workspaceId: true },
            loadEagerRelations: false
        })
        if (!assistant?.workspaceId) throw new NotFoundException()
        const workspaceId = assistant.workspaceId
        const result = await this.queries.execute(
            new McpDiscoveryQuery({ xpertId, workspaceId, tenantId, organizationId, userId }, target)
        )
        const service = result.services.find((s) => s.id === target)
        if (!service) throw new NotFoundException()
        return { workspaceId, ...service }
    }
}
