import { mapTranslationLanguage } from '@xpert-ai/contracts'
import { InvalidConfigurationException } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { CommandHandler, ICommandHandler, QueryBus } from '@nestjs/cqrs'
import { I18nService } from 'nestjs-i18n'
import { CopilotGetOneQuery } from '../../../copilot/queries'
import { ModelUsageLimitException } from '../../../copilot-usage/model-usage/model-usage-acknowledgement'
import { ModelAccessService } from '../../../model-access'
import { CopilotUsageService } from '../../../copilot-usage'
import { CopilotTokenRecordCommand } from '../token-record.command'

@CommandHandler(CopilotTokenRecordCommand)
export class CopilotTokenRecordHandler implements ICommandHandler<CopilotTokenRecordCommand> {
    constructor(
        private readonly queryBus: QueryBus,
        private readonly modelAccessService: ModelAccessService,
        private readonly copilotUsageService: CopilotUsageService,
        private readonly i18nService: I18nService
    ) {}

    public async execute(command: CopilotTokenRecordCommand) {
        const { input } = command
        const { organizationId, userId, model, tokenUsed, xpertId, threadId } = input
        const copilotId = input.executionModel?.copilotId ?? input.source?.id ?? input.copilotId ?? input.copilot?.id

        if (!model) {
            throw new InvalidConfigurationException(
                await this.i18nService.t('copilot.Error.TokenNoModel', {
                    lang: mapTranslationLanguage(RequestContext.getLanguageCode())
                })
            )
        }

        if (tokenUsed > 0) {
            const copilot =
                input.source ??
                input.copilot ??
                (await this.queryBus.execute(new CopilotGetOneQuery(input.tenantId, copilotId, ['modelProvider'])))
            const modelType =
                input.modelType ??
                input.modelAccess?.modelType ??
                ('copilotModel' in copilot ? copilot.copilotModel?.modelType : undefined)
            if (!modelType) {
                throw new InvalidConfigurationException(
                    await this.i18nService.t('copilot.Error.TokenNoModel', {
                        lang: mapTranslationLanguage(RequestContext.getLanguageCode())
                    })
                )
            }
            const modelAccess =
                input.modelAccess ??
                (await this.modelAccessService.assertCanUseModel({
                    tenantId: input.tenantId,
                    organizationId,
                    userId,
                    xpertId,
                    copilotId,
                    copilotModelId: model,
                    modelType
                }))
            const billableUserId = modelAccess.billableUserId
            // Replays must use the same provider scope for ledger and quota-delivery deduplication.
            // A null provider organization is the pinned tenant scope, not a missing value.
            const usageSource = input.executionModel
                ? {
                      id: input.executionModel.copilotId,
                      organizationId: input.executionModel.providerOrganizationId,
                      tokenBalance: copilot.tokenBalance,
                      modelProvider: {
                          id: input.executionModel.providerScopeId,
                          providerName: input.executionModel.provider
                      }
                  }
                : copilot
            const { delivery, settlementStatus } = await this.copilotUsageService.recordTokenUsage(
                {
                    tenantId: input.tenantId,
                    organizationId,
                    copilotOrganizationId: usageSource.organizationId ?? null,
                    userId: billableUserId,
                    tokenLimit: usageSource.tokenBalance,
                    execution: input.execution,
                    originId: threadId,
                    originExecutionId: input.originExecutionId,
                    xpertId,
                    copilotId: usageSource.id,
                    providerScopeId: usageSource.modelProvider.id ?? usageSource.id,
                    provider: usageSource.modelProvider.providerName,
                    modelAccess
                },
                {
                    tokenDetails: input.tokenDetails,
                    requestId: input.requestId,
                    recordedAt: input.recordedAt,
                    model,
                    modelType,
                    promptTokens: input.promptTokens,
                    completionTokens: input.completionTokens,
                    totalTokens: tokenUsed,
                    priceAmount: input.priceUsed,
                    priceCurrency: input.currency,
                    pricingStatus: input.pricingStatus,
                    priceAuthority: input.priceAuthority,
                    pricingBreakdown: input.pricingBreakdown
                }
            )
            if (delivery?.userTokenLimitExceeded) {
                throw new ModelUsageLimitException(
                    await this.i18nService.t('copilot.Error.TokenExceedsLimit', {
                        lang: mapTranslationLanguage(RequestContext.getLanguageCode())
                    }),
                    settlementStatus
                )
            }

            if (delivery?.organizationTokenLimitExceeded) {
                throw new ModelUsageLimitException(
                    await this.i18nService.t('copilot.Error.TokenExceedsOrgLimit', {
                        lang: mapTranslationLanguage(RequestContext.getLanguageCode())
                    }),
                    settlementStatus
                )
            }
            return settlementStatus
        }
        return 'ignored' as const
    }
}
