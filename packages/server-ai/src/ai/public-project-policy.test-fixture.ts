import { Controller, Get, Post, UseGuards } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ViewOperations } from '@xpert-ai/server-core'
import { AssistantOperations } from '../authorization/assistant-operations'
import { AllowClientSecretBindings } from '../../../server/src/shared/decorators/allowed-client-secret-bindings.decorator'
import { Permissions } from '../../../server/src/shared/decorators/permissions'
import { ApiKeyOrClientSecretAuthGuard } from '../../../server/src/shared/guards/api-key-or-client-secret.guard'
import { ResourceAction } from '../../../server/src/authorization/model'

export const invoked = jest.fn()
@Controller('policy')
@UseGuards(ApiKeyOrClientSecretAuthGuard)
@AllowClientSecretBindings(SecretTokenBindingType.PUBLIC)
@Permissions(AIPermissionsEnum.XPERT_PROJECT_VIEW)
export class PolicyController {
    @Get(':hostType/:hostId/views/:viewKey/missing')
    missing() {
        invoked()
    }

    @Post(':hostType/:hostId/views/:viewKey/write')
    @ResourceAction(ViewOperations.ReadManifest)
    write() {
        invoked()
    }

    @Get(':hostType/:hostId/views/:viewKey/execute')
    @ResourceAction(ViewOperations.ExecuteAction)
    execute() {
        invoked()
    }

    @Get(':hostType/:hostId/views/:viewKey/manage')
    @Permissions(AIPermissionsEnum.XPERT_PROJECT_EDIT)
    @ResourceAction(ViewOperations.ReadData)
    manage() {
        invoked()
    }

    @Post('chat')
    @Permissions(AIPermissionsEnum.CHAT_VIEW)
    @ResourceAction(AssistantOperations.Chat)
    chat() {
        return RequestContext.currentApiPrincipal()?.resourceScope
    }
}
