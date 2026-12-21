import { loadRoleSnapshots } from '../../../copilot/llm-defaults'
import { BaseChatModel } from '@langchain/core/language_models/chat_models'
import { ICopilot, mapTranslationLanguage } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/server-core'
import { IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs'
import { I18nService } from 'nestjs-i18n'
import { CopilotGetOneQuery } from '../../../copilot'
import { CopilotModelGetChatModelQuery } from '../../../copilot-model'
import { XpertCopilotNotFoundException } from '../../../core/errors'
import { GetXpertChatModelQuery } from '../get-xpert-chat-model.query'

@QueryHandler(GetXpertChatModelQuery)
export class GetXpertChatModelQueryHandler implements IQueryHandler<GetXpertChatModelQuery> {
    constructor(
        private readonly queryBus: QueryBus,
        private readonly i18n: I18nService
    ) {}

    public async execute(command: GetXpertChatModelQuery) {
        const { xpert, agent, options } = command
        const { tenantId } = xpert

        const role = agent?.options?.defaultModelRole ?? xpert.options?.modelSelection?.defaultModelRole
        const copilotModel =
            options?.copilotModel ??
            agent?.copilotModel ??
            (role ? (await loadRoleSnapshots(this.queryBus, new Set([role])))[role] : xpert.copilotModel)

        let copilot: ICopilot = null
        const copilotId = copilotModel?.copilotId ?? xpert.copilotModel?.copilotId
        if (copilotId) {
            copilot = await this.queryBus.execute(new CopilotGetOneQuery(tenantId, copilotId, ['modelProvider']))
        } else {
            throw new XpertCopilotNotFoundException(
                await this.i18n.t('xpert.Error.XpertCopilotNotFound', {
                    lang: mapTranslationLanguage(RequestContext.getLanguageCode())
                })
            )
        }

        return await this.queryBus.execute<CopilotModelGetChatModelQuery, BaseChatModel>(
            new CopilotModelGetChatModelQuery(copilot, copilotModel, {
                ...options,
                xpertId: xpert.id,
                threadId: options?.threadId
            })
        )
    }
}
