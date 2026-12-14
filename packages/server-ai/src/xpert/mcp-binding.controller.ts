import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common'
import { Permissions, ZodValidationPipe } from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { invalidSetup } from '../mcp-consumer/mcp-setup.schema'
import { WorkspaceAuthoringGuard } from '../xpert-workspace/guards/workspace-authoring.guard'
import { XpertGuard } from './guards/xpert.guard'
import { XpertService } from './xpert.service'

const binding = z
    .object({ workspaceId: z.string().uuid(), toolsetId: z.string().uuid(), enabled: z.array(z.string()).min(1) })
    .strict()

@Controller()
@Permissions(AIPermissionsEnum.XPERT_EDIT)
export class McpBindingController {
    constructor(private readonly assistants: XpertService) {}

    @Get('by-workspace/:workspaceId/mcp-bindings/:toolsetId')
    @UseGuards(WorkspaceAuthoringGuard)
    @Header('Cache-Control', 'no-store')
    targets(@Param('workspaceId') workspaceId: string, @Param('toolsetId', ParseUUIDPipe) toolsetId: string) {
        return this.assistants.listMcpBindingTargets(workspaceId, toolsetId)
    }

    @Post(':id/draft/mcp')
    @UseGuards(XpertGuard)
    async bind(
        @Param('id') id: string,
        @Body(new ZodValidationPipe(binding, invalidSetup)) body: z.output<typeof binding>
    ) {
        await this.assistants.bindMcpToolset(id, body.workspaceId, body.toolsetId, body.enabled)
        return { id }
    }
}
