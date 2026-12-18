import { BadRequestException, Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common'
import {
    AIPermissionsEnum,
    SecretTokenBindingType,
    resourceCardActionRequestSchema,
    type ResourceCardActionRequest
} from '@xpert-ai/contracts'
import {
    Public,
    Permissions,
    ApiKeyOrClientSecretAuthGuard,
    AllowClientSecretBindings,
    ZodValidationPipe
} from '@xpert-ai/server-core'
import { ResourceCardActionGateway } from './action-gateway.service'

@Public()
@AllowClientSecretBindings(SecretTokenBindingType.USER_CONVERSATION, SecretTokenBindingType.USER_XPERT)
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@Controller('resource-cards/actions')
@Permissions(AIPermissionsEnum.CHAT_VIEW)
export class ResourceCardActionsController {
    constructor(private readonly gateway: ResourceCardActionGateway) {}
    @Post()
    @HttpCode(200)
    submit(
        @Body(
            new ZodValidationPipe(
                resourceCardActionRequestSchema,
                () =>
                    new BadRequestException({
                        outcome: 'invalid',
                        messageKey: 'resourceCard.actions.invalid',
                        retryable: false
                    })
            )
        )
        request: ResourceCardActionRequest
    ) {
        return this.gateway.submit(request)
    }
}
