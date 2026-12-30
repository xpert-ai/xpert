import { Controller, Get, Param, UseGuards } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import {
    AllowClientSecretBindings,
    ApiKeyOrClientSecretAuthGuard,
    Public,
    ResourceAction,
    ResourceEndpointPermission,
    UUIDValidationPipe
} from '@xpert-ai/server-core'
import { AssistantOperations } from '../../authorization/assistant-operations'
import { PublicProjectHistoryService } from './public-project-history.service'

@Public()
@AllowClientSecretBindings(SecretTokenBindingType.PUBLIC_WORKBENCH)
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@Controller('projects/:projectId/public-conversations')
export class PublicProjectHistoryController {
    constructor(private readonly history: PublicProjectHistoryService) {}

    @Get()
    @ResourceEndpointPermission(AIPermissionsEnum.CHAT_VIEW)
    @ResourceAction(AssistantOperations.ReadProjectHistory)
    list(@Param('projectId', UUIDValidationPipe) projectId: string) {
        return this.history.list(projectId)
    }

    @Get(':conversationId/messages')
    @ResourceEndpointPermission(AIPermissionsEnum.CHAT_VIEW)
    @ResourceAction(AssistantOperations.ReadProjectHistory)
    messages(
        @Param('projectId', UUIDValidationPipe) projectId: string,
        @Param('conversationId', UUIDValidationPipe) conversationId: string
    ) {
        return this.history.messages(projectId, conversationId)
    }
}
