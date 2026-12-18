import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import {
    Public,
    Permissions,
    UUIDValidationPipe,
    ApiKeyOrClientSecretAuthGuard,
    AllowClientSecretBindings
} from '@xpert-ai/server-core'
import { GroupScopeGuard } from '../group-scope.guard'
import { GroupCardsService } from './group-cards.service'

@Public()
@AllowClientSecretBindings(SecretTokenBindingType.USER_CONVERSATION)
@UseGuards(ApiKeyOrClientSecretAuthGuard, GroupScopeGuard)
@Controller('groups/:groupId/messages/:messageId/resource-cards')
@Permissions(AIPermissionsEnum.CHAT_VIEW)
export class GroupCardsController {
    constructor(private readonly cards: GroupCardsService) {}

    @Post('resolve')
    resolve(
        @Param('groupId', UUIDValidationPipe) groupId: string,
        @Param('messageId', UUIDValidationPipe) messageId: string,
        @Body() body: unknown
    ) {
        return this.cards.resolve(groupId, messageId, body)
    }

    @Post('quote')
    quote(
        @Param('groupId', UUIDValidationPipe) groupId: string,
        @Param('messageId', UUIDValidationPipe) messageId: string,
        @Body() body: unknown
    ) {
        return this.cards.quote(groupId, messageId, body)
    }

    @Post('review')
    review(
        @Param('groupId', UUIDValidationPipe) groupId: string,
        @Param('messageId', UUIDValidationPipe) messageId: string,
        @Body() body: unknown
    ) {
        return this.cards.review(groupId, messageId, body)
    }

    @Post('confirm')
    submit(
        @Param('groupId', UUIDValidationPipe) groupId: string,
        @Param('messageId', UUIDValidationPipe) messageId: string,
        @Body() body: unknown
    ) {
        return this.cards.submit(groupId, messageId, body)
    }
}
