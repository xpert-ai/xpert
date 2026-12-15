import { assertEmbeddingConfiguration } from '../../utils/embedding-configuration'
import {
    AiModelTypeEnum,
    IModelAccessResolution,
    mapTranslationLanguage,
    ModelUsagePricingContext,
    ModelUsageReport,
    ModelPropertyKey,
    readModelConfiguration
} from '@xpert-ai/contracts'
import { reportedPricing, runUsageSteps, tokenUsageFields } from '../../../copilot-user/commands/usage-callbacks'
import { Logger } from '@nestjs/common'
import { CommandBus, IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs'
import { applyModelContextSize, RequestContext } from '@xpert-ai/plugin-sdk'
import { I18nService } from 'nestjs-i18n'
import {
    CopilotCheckLimitCommand,
    CopilotModelUsageRecordCommand,
    CopilotTokenRecordCommand
} from '../../../copilot-user'
import { CopilotModelNotFoundException, ExceedingLimitException } from '../../../core/errors'
import { CopilotModelGetChatModelQuery } from '../get-chat-model.query'
import { CopilotGetOneQuery } from '../../../copilot/queries'
import { resolveProviderModelConfiguration } from '../../utils/resolve-provider-model-configuration'
import { resolveModelVisionSupport, setModelVisionSupport } from '../../model-capabilities'
import { BoundedEmbeddings, embeddingBatchSize } from '../../utils/embedding-batches'
import { captureTokenSource, tokenReportIds } from '../../../copilot-user/commands/token-record.command'
import { createNativeModelBudgetGate } from '../../../shared/agent/native-model-budget'
import { resolveServiceOperationUserId } from '../../../shared/service-operation'

@QueryHandler(CopilotModelGetChatModelQuery)
export class CopilotModelGetChatModelHandler implements IQueryHandler<CopilotModelGetChatModelQuery> {
    readonly #logger = new Logger(CopilotModelGetChatModelHandler.name)

    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly i18nService: I18nService
    ) {}

    public async execute(command: CopilotModelGetChatModelQuery) {
        const { abortController, usageCallback, modelUsageCallback, modelAccessCallback, xpertId, threadId } =
            command.options ?? {}
        let copilot = command.copilot
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = resolveServiceOperationUserId({
            tenantId,
            organizationId,
            userId: RequestContext.currentUserId()
        })
        const budgetGate = createNativeModelBudgetGate(
            this.commandBus,
            { tenantId, organizationId, userId },
            command.options?.resolveExecutionId
        )

        const copilotModel = command.copilotModel ?? copilot?.copilotModel
        if (!copilotModel) {
            throw new CopilotModelNotFoundException(
                this.i18nService.t('copilot.Error.AIModelNotFound', {
                    lang: mapTranslationLanguage(RequestContext.getLanguageCode())
                })
            )
        }
        const modelName = copilotModel.model
        const invocation = command.options?.invocation

        if (!copilot) {
            copilot = await this.queryBus.execute(
                new CopilotGetOneQuery(tenantId, copilotModel.copilotId, ['modelProvider'])
            )
        }

        // Check token limit
        const modelAccess = await this.commandBus.execute<CopilotCheckLimitCommand, IModelAccessResolution>(
            new CopilotCheckLimitCommand({
                tenantId,
                organizationId,
                userId,
                xpertId,
                copilot,
                model: modelName,
                invocation,
                modelType: copilotModel.modelType
            })
        )

        const { modelProvider, customModels, resolvedCopilotModel } = await resolveProviderModelConfiguration(
            this.queryBus,
            copilot,
            copilotModel
        )
        if (invocation) assertEmbeddingConfiguration({ ...resolvedCopilotModel, copilot }, invocation.index)
        modelAccessCallback?.(modelAccess)
        const resolveUsagePricingSnapshot = async (context: ModelUsagePricingContext) =>
            modelProvider
                .getModelManager(copilotModel.modelType)
                .getUsagePricingSnapshot(modelName, copilot.modelProvider.credentials, {
                    ...context,
                    model: modelName
                })

        const tokenSource = captureTokenSource(copilot)
        const reportId = tokenReportIds()
        const model = await modelProvider.getModelInstance(
            copilotModel.modelType,
            {
                ...resolvedCopilotModel,
                copilot
            },
            {
                verbose: Logger.isLevelEnabled('verbose'),
                modelProperties: customModels[0]?.modelProperties,
                resolveUsagePricingSnapshot,
                handleModelUsage:
                    copilotModel.modelType === AiModelTypeEnum.LLM
                        ? undefined
                        : async (report: ModelUsageReport) => {
                              const normalizedReport: ModelUsageReport = {
                                  ...report,
                                  model: modelName,
                                  modelType: copilotModel.modelType
                              }
                              const pricingSnapshot =
                                  normalizedReport.pricingSnapshot ??
                                  (await reportedPricing(() =>
                                      resolveUsagePricingSnapshot({
                                          model: modelName,
                                          operation: normalizedReport.operation,
                                          modality: normalizedReport.modality,
                                          pricingDimensions: normalizedReport.pricingDimensions,
                                          startedAt: normalizedReport.recordedAt
                                      })
                                  ))
                              await runUsageSteps(
                                  () => modelUsageCallback?.(normalizedReport),
                                  () =>
                                      this.recordModelUsage(
                                          new CopilotModelUsageRecordCommand({
                                              tenantId,
                                              organizationId,
                                              userId,
                                              xpertId,
                                              originId: invocation?.originId ?? threadId,
                                              threadId,
                                              copilot,
                                              modelAccess,
                                              report: normalizedReport,
                                              pricingSnapshot
                                          }),
                                          abortController
                                      )
                              )
                          },
                handleLLMTokens: async (input) => {
                    // Capture before awaiting callbacks; resumptions may reuse the same model instance.
                    const originExecutionId = command.options.resolveExecutionId?.()
                    const recordedAt = new Date()
                    const requestId = reportId(input)
                    const { usage } = input
                    const record =
                        usage && usage.type !== 'estimated'
                            ? {
                                  tenantId,
                                  requestId,
                                  source: tokenSource,
                                  recordedAt,
                                  organizationId,
                                  userId,
                                  xpertId,
                                  threadId,
                                  originExecutionId,
                                  copilotId: tokenSource.id,
                                  model: input.model || modelName,
                                  modelType: copilotModel.modelType,
                                  modelAccess,
                                  ...tokenUsageFields(usage),
                                  abortController
                              }
                            : undefined
                    await runUsageSteps(
                        () => budgetGate.record(requestId, usage),
                        () => usage && usageCallback?.(usage),
                        () => record && this.recordUsage(record)
                    )
                }
            }
        )

        if (copilotModel.modelType === AiModelTypeEnum.TEXT_EMBEDDING && model && 'embedDocuments' in model) {
            const properties = customModels[0]?.modelProperties
            const configuration = readModelConfiguration(properties)
            const declaredLimit = modelProvider
                .getProviderModels(AiModelTypeEnum.TEXT_EMBEDDING)
                .find((entry) => entry.model === modelName)?.model_properties?.[ModelPropertyKey.MAX_CHUNKS]
            return new BoundedEmbeddings(
                model,
                embeddingBatchSize(
                    declaredLimit,
                    properties?.[ModelPropertyKey.MAX_CHUNKS],
                    configuration?.modelType === AiModelTypeEnum.TEXT_EMBEDDING ? configuration.batchSize : undefined,
                    resolvedCopilotModel.options?.[ModelPropertyKey.MAX_CHUNKS]
                ),
                invocation?.index.dimensions
            )
        }
        if (copilotModel.modelType === AiModelTypeEnum.LLM) {
            applyModelContextSize(model, copilotModel)
            budgetGate.attach(model)
        }
        return setModelVisionSupport(
            model,
            resolveModelVisionSupport(modelName, customModels, modelProvider.getProviderModels(copilotModel.modelType))
        )
    }

    private async recordUsage(
        input: CopilotTokenRecordCommand['input'] & {
            abortController?: AbortController
        }
    ) {
        const { abortController, ...record } = input
        try {
            await this.commandBus.execute(new CopilotTokenRecordCommand(record))
        } catch (error) {
            if (error instanceof ExceedingLimitException) {
                if (abortController && !abortController.signal.aborted) {
                    abortController.abort(error.message)
                }
                return
            }
            this.#logger.error(error)
        }
    }

    private async recordModelUsage(command: CopilotModelUsageRecordCommand, abortController?: AbortController) {
        try {
            await this.commandBus.execute(command)
        } catch (error) {
            if (command.input.report.modelType === AiModelTypeEnum.TEXT_EMBEDDING) throw error
            if (error instanceof ExceedingLimitException) {
                if (abortController && !abortController.signal.aborted) {
                    abortController.abort(error.message)
                }
                return
            }
            this.#logger.error(error)
        }
    }
}
