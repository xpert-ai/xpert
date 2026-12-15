import { Controller, Get, Header, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions } from '@xpert-ai/server-core'
import type { Response } from 'express'
import { WorkspaceAuthoringGuard } from '../../xpert-workspace/guards/workspace-authoring.guard'
import { McpUpgradeService } from './mcp-upgrade.service'

@Controller('mcp-consumer/:workspaceId/:toolsetId')
@Permissions(AIPermissionsEnum.XPERT_EDIT)
@UseGuards(WorkspaceAuthoringGuard)
export class McpUpgradeController {
    constructor(private readonly service: McpUpgradeService) {}
    @Get('tools/version')
    @Header('Cache-Control', 'no-store')
    state(
        @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
        @Param('toolsetId', ParseUUIDPipe) toolsetId: string
    ) {
        return this.service.state(workspaceId, toolsetId)
    }

    @Post('tools/check')
    @Header('Cache-Control', 'no-store')
    check(
        @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
        @Param('toolsetId', ParseUUIDPipe) toolsetId: string
    ) {
        return this.service.check(workspaceId, toolsetId)
    }

    @Post('tools/upgrade')
    @Header('Cache-Control', 'no-store')
    upgrade(
        @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
        @Param('toolsetId', ParseUUIDPipe) toolsetId: string
    ) {
        return this.service.upgrade(workspaceId, toolsetId)
    }

    @Post('watch')
    @Header('Cache-Control', 'no-store')
    async watch(
        @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
        @Param('toolsetId', ParseUUIDPipe) toolsetId: string,
        @Res({ passthrough: true }) response: Response
    ) {
        const abort = new AbortController()
        const cancel = () => abort.abort()
        response.once('close', cancel)
        try {
            return await this.service.watch(workspaceId, toolsetId, abort.signal)
        } finally {
            response.off('close', cancel)
        }
    }
}
