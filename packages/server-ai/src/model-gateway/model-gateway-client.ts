import { BaseChatModel } from '@langchain/core/language_models/chat_models'
import { ILLMUsage, IModelAccessResolution } from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { ModelRuntimeService } from '../shared/runtime/model-runtime.service'
import { ModelGatewayPublication } from './model-gateway-publication.entity'
import { modelGatewayMessage } from './model-gateway.i18n'
import type { RequestReasoningControls } from '../shared/agent/middleware-runtime/request-reasoning'

export async function createGatewayChatModel(
    runtimeService: ModelRuntimeService,
    publication: ModelGatewayPublication,
    resolution: IModelAccessResolution,
    usageCallback: (usage: ILLMUsage) => void,
    reasoning: RequestReasoningControls = {}
) {
    const client = await runtimeService.createModelClient<BaseChatModel>(
        {
            copilotId: publication.copilotId,
            model: publication.copilotModelId,
            modelType: publication.modelType
        },
        {
            usageCallback,
            modelAccessOverride: resolution,
            skipTokenRecord: true,
            ...reasoning
        },
        {
            tenantId: publication.tenantId,
            organizationId: publication.organizationId ?? null,
            userId: resolution.billableUserId
        }
    )
    if (!client || typeof client.invoke !== 'function' || typeof client.stream !== 'function') {
        throw new BadRequestException(
            modelGatewayMessage('ModelGatewaySourceNotChat', 'Published source is not a chat model.')
        )
    }
    return client
}
