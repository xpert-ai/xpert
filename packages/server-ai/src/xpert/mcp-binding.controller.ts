import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common'
import { Permissions, ZodValidationPipe } from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { invalidSetup } from '../mcp-consumer/mcp-setup.schema'
import { XpertGuard } from './guards/xpert.guard'
import { XpertService } from './xpert.service'

const binding = z
    .object({ workspaceId: z.string().uuid(), toolsetId: z.string().uuid(), enabled: z.array(z.string()).min(1) })
    .strict()

@Controller()
@Permissions(AIPermissionsEnum.XPERT_EDIT)
export class McpBindingController {
    constructor(private readonly assistants: XpertService) {}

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
