import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Body, Controller, Get, Header, Param, Post, UseGuards } from '@nestjs/common'
import { Permissions, ZodValidationPipe } from '@xpert-ai/server-core'
import { WorkspaceAuthoringGuard } from '../xpert-workspace/guards/workspace-authoring.guard'
import { WorkspaceGuard } from '../xpert-workspace/guards/workspace.guard'
import { CommitInput, commitInput, invalidSetup, PreviewInput, previewInput } from './mcp-setup.schema'
import { McpSetupService } from './mcp-setup.service'

@Controller('mcp-consumer/setup')
export class McpSetupController {
    constructor(private readonly service: McpSetupService) {}

    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @Get('mine')
    @Header('Cache-Control', 'no-store')
    mine() {
        return this.service.mine()
    }

    @Get(':workspaceId/services')
    @Header('Cache-Control', 'no-store')
    @UseGuards(WorkspaceGuard)
    services(@Param('workspaceId') workspaceId: string) {
        return this.service.list(workspaceId)
    }

    @Post(':workspaceId/preview')
    @Permissions(AIPermissionsEnum.XPERT_EDIT)
    @UseGuards(WorkspaceAuthoringGuard)
    preview(
        @Param('workspaceId') workspaceId: string,
        @Body(new ZodValidationPipe(previewInput, invalidSetup)) input: PreviewInput
    ) {
        return this.service.preview(workspaceId, input)
    }
    @Post(':workspaceId/commit')
    @Permissions(AIPermissionsEnum.XPERT_EDIT)
    @UseGuards(WorkspaceAuthoringGuard)
    commit(
        @Param('workspaceId') workspaceId: string,
        @Body(new ZodValidationPipe(commitInput, invalidSetup)) input: CommitInput
    ) {
        return this.service.commit(workspaceId, input)
    }
}
