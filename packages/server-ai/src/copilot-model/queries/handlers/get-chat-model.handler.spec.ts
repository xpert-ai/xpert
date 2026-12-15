import { Embeddings } from '@langchain/core/embeddings'
jest.mock('../../utils/context-size', () => ({
    ensureCopilotModelContextSize: jest.fn()
}))

import { FakeStreamingChatModel } from '../../../shared/agent/fake-streaming-chat-model'
import { HumanMessage } from '@langchain/core/messages'
import {
    AiModelTypeEnum,
    FetchFrom,
    ICopilotProviderModel,
    IModelAccessResolution,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessSourceEnum,
    ModelFeature,
    ParameterRule,
    ParameterType
} from '@xpert-ai/contracts'
import { ChatOAICompatReasoningModel, getModelContextSize, RequestContext } from '@xpert-ai/plugin-sdk'
import { AIModelGetProviderQuery } from '../../../ai-model'
import { GetCopilotProviderModelQuery } from '../../../copilot-provider'
import {
    CopilotCheckLimitCommand,
    CopilotModelUsageRecordCommand,
    CopilotTokenRecordCommand
} from '../../../copilot-user'
import { CopilotModelGetChatModelQuery } from '../get-chat-model.query'
import { CopilotModelGetChatModelHandler } from './get-chat-model.handler'
import {
    AdmitPipelineModelCallCommand,
    SettlePipelineModelCallCommand
} from '../../../xpert-project/pipeline/budget/pipeline-model-budget.command'
import { prepareMessagesForModel } from '../../model-capabilities'

describe('CopilotModelGetChatModelHandler', () => {
    it('preserves the configured window on an OpenAI-compatible client with an endpoint alias', async () => {
        const f = createFixture([], AiModelTypeEnum.LLM, [], { context_size: 256000, max_tokens: 16384 })
        const client = new ChatOAICompatReasoningModel({ apiKey: 'test-placeholder', model: 'gpt-6.1-sol' })
        f.getModelInstance.mockReturnValue(client)

        const result = await f.handler.execute(f.query)

        expect(result).toBe(client)
        expect(getModelContextSize(client)).toBe(256000)
        expect(getModelContextSize(f.query.copilotModel)).toBe(256000)
    })

    it('keeps the primary runtime configuration aligned with a smaller declared provider window', async () => {
        const f = createFixture([], AiModelTypeEnum.LLM, [], { context_size: 256000 })
        const client = new ChatOAICompatReasoningModel({ apiKey: 'test-placeholder', model: 'custom-endpoint' })
        Object.assign(client, { profile: { maxInputTokens: 32768 } })
        f.getModelInstance.mockReturnValue(client)

        await f.handler.execute(f.query)

        expect(getModelContextSize(client)).toBe(32768)
        expect(getModelContextSize(f.query.copilotModel)).toBe(32768)
    })

    it.each([
        { declaredLimit: 10, configured: 16, expected: [10, 10, 4] },
        { declaredLimit: undefined, configured: 16, expected: [10, 10, 4] },
        { declaredLimit: 10, configured: 8, expected: [8, 8, 8] },
        { declaredLimit: 64, configured: 16, expected: [16, 8] }
    ])(
        'bounds adapter calls (limit=$declaredLimit, configuration=$configured)',
        async ({ declaredLimit, configured, expected }) => {
            const batches: string[][] = []
            class Endpoint extends Embeddings {
                constructor() {
                    super({})
                }
                async embedDocuments(texts: string[]) {
                    batches.push(texts)
                    if (texts.length > (declaredLimit ?? 10)) throw new Error('upstream batch limit exceeded')
                    return texts.map((text) => [Number(text)])
                }
                async embedQuery(text: string) {
                    return [Number(text)]
                }
            }
            const f = createFixture(
                [],
                AiModelTypeEnum.TEXT_EMBEDDING,
                [],
                { max_chunks: 16 },
                {
                    max_chunks: 16,
                    model_configuration: {
                        modelType: AiModelTypeEnum.TEXT_EMBEDDING,
                        contextSize: 8192,
                        maxConcurrency: 1,
                        batchSize: configured
                    }
                }
            )
            if (declaredLimit)
                f.getProviderModels.mockReturnValue([
                    {
                        model: f.query.copilotModel.model,
                        model_properties: { max_chunks: declaredLimit }
                    }
                ])
            f.getModelInstance.mockReturnValue(new Endpoint())
            const model = await f.handler.execute(f.query)
            if (!('embedDocuments' in model)) throw new Error('Expected embedding client')
            const texts = Array.from({ length: 24 }, (_, index) => String(index))
            expect(await model.embedDocuments(texts)).toEqual(texts.map((text) => [Number(text)]))
            expect(batches.map((batch) => batch.length)).toEqual(expected)
            expect(await model.embedQuery('3')).toEqual([3])
            expect(f.modelAccessCallback).toHaveBeenCalledWith(f.modelAccess)
        }
    )

    function createFixture(
        features: ModelFeature[] = [],
        modelType = AiModelTypeEnum.LLM,
        parameterRules: ParameterRule[] = [],
        modelOptions?: Record<string, unknown>,
        modelProperties?: ICopilotProviderModel['modelProperties']
    ) {
        const modelAccess: IModelAccessResolution = {
            allowed: true,
            channel: ModelAccessChannelEnum.Xpert,
            billableUserId: 'creator-user',
            copilotId: 'copilot-1',
            copilotModelId: 'qwen3.6-plus',
            provider: 'tongyi',
            modelType,
            model: 'qwen3.6-plus',
            accessSource: ModelAccessSourceEnum.Grant,
            grantId: 'grant-1',
            multiplier: 1,
            scope: ModelAccessOwnershipScopeEnum.Tenant
        }
        const commandBus = {
            execute: jest.fn().mockImplementation(async (command) => {
                if (command instanceof CopilotCheckLimitCommand) {
                    return modelAccess
                }
                return undefined
            })
        }
        const model = new FakeStreamingChatModel({ sleep: 0 })
        const getModelInstance = jest.fn().mockReturnValue(model)
        const getProviderModels = jest.fn().mockReturnValue([
            {
                model: 'qwen3.6-plus',
                model_type: modelType,
                fetch_from: FetchFrom.PREDEFINED_MODEL,
                model_properties: {},
                features,
                label: { en_US: 'qwen3.6-plus', zh_Hans: 'qwen3.6-plus' }
            }
        ])
        const getParameterRules = jest.fn().mockReturnValue(parameterRules)
        const getUsagePricingSnapshot = jest.fn().mockReturnValue({
            capturedAt: '2026-08-17T00:00:00.000Z',
            rules: []
        })
        const getModelManager = jest.fn().mockReturnValue({ getParameterRules, getUsagePricingSnapshot })
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query instanceof GetCopilotProviderModelQuery) {
                    return modelProperties ? [{ modelProperties }] : []
                }
                if (query instanceof AIModelGetProviderQuery) {
                    return {
                        name: 'tongyi',
                        getModelInstance,
                        getProviderModels,
                        getModelManager
                    }
                }
                throw new Error(`Unexpected query: ${query?.constructor?.name}`)
            })
        }
        const handler = new CopilotModelGetChatModelHandler(
            commandBus as never,
            queryBus as never,
            { t: jest.fn().mockReturnValue('not found') } as never
        )
        const modelAccessCallback = jest.fn()
        const query = new CopilotModelGetChatModelQuery(
            {
                id: 'copilot-1',
                modelProvider: {
                    id: 'provider-1',
                    providerName: 'tongyi'
                }
            } as never,
            {
                copilotId: 'copilot-1',
                model: 'qwen3.6-plus',
                modelType,
                options: modelOptions
            } as never,
            {
                usageCallback: jest.fn(),
                modelAccessCallback,
                xpertId: 'xpert-1',
                threadId: 'thread-1'
            }
        )

        return {
            commandBus,
            getModelInstance,
            getProviderModels,
            getParameterRules,
            getUsagePricingSnapshot,
            handler,
            model,
            modelAccess,
            modelAccessCallback,
            query
        }
    }

    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('assistant-tech-user')
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    it('includes xpertId when pre-checking copilot limits', async () => {
        const { commandBus, handler, query } = createFixture()

        await handler.execute(query)

        expect(commandBus.execute).toHaveBeenCalledWith(expect.any(CopilotCheckLimitCommand))
        const checkCommand = commandBus.execute.mock.calls[0][0] as CopilotCheckLimitCommand
        expect(checkCommand.input).toMatchObject({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'assistant-tech-user',
            xpertId: 'xpert-1',
            model: 'qwen3.6-plus',
            modelType: AiModelTypeEnum.LLM
        })
    })

    it('reuses the call-start authorization snapshot when recording usage', async () => {
        const { commandBus, getModelInstance, handler, modelAccess, modelAccessCallback, query } = createFixture()

        await handler.execute(query)
        expect(modelAccessCallback).toHaveBeenCalledWith(modelAccess)
        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleLLMTokens({
            model: 'qwen3.6-plus',
            usage: { totalTokens: 120 }
        })

        const recordCommand = commandBus.execute.mock.calls
            .map(([command]) => command)
            .find((command) => command instanceof CopilotTokenRecordCommand) as CopilotTokenRecordCommand
        expect(recordCommand.input).toMatchObject({
            model: 'qwen3.6-plus',
            modelType: AiModelTypeEnum.LLM,
            modelAccess,
            tokenUsed: 120
        })
        expect(
            commandBus.execute.mock.calls.filter(([command]) => command instanceof CopilotCheckLimitCommand)
        ).toHaveLength(1)
    })

    it('retains the original connection and one fallback ID per legacy usage event', async () => {
        const { commandBus, getModelInstance, handler, query } = createFixture()
        await handler.execute(query)
        const { handleLLMTokens } = getModelInstance.mock.calls[0][2]
        Object.assign(query.copilot.modelProvider, { id: 'replaced', providerName: 'other' })
        const usage = { totalTokens: 9 }
        await handleLLMTokens({ model: 'alias', usage })
        await handleLLMTokens({ model: 'alias', usage })
        await handleLLMTokens({ model: 'alias', usage: { ...usage } })
        const reports = commandBus.execute.mock.calls
            .map(([command]) => command)
            .filter((command) => command instanceof CopilotTokenRecordCommand)
            .map((command) => command.input)
        expect(reports[0].source.modelProvider).toEqual({ id: 'provider-1', providerName: 'tongyi' })
        expect(reports[0].requestId).toEqual(reports[1].requestId)
        expect(reports[0].requestId).not.toEqual(reports[2].requestId)
    })

    it('waits for the execution usage callback before recording provider usage', async () => {
        const { commandBus, getModelInstance, handler, query } = createFixture()
        let releaseUsage: () => void
        query.options.usageCallback = jest.fn(
            () =>
                new Promise<void>((resolve) => {
                    releaseUsage = resolve
                })
        )

        await handler.execute(query)
        const modelOptions = getModelInstance.mock.calls[0][2]
        const reporting = modelOptions.handleLLMTokens({
            model: 'qwen3.6-plus',
            usage: { totalTokens: 120 }
        })
        await Promise.resolve()

        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotTokenRecordCommand)).toBe(
            false
        )

        releaseUsage!()
        await reporting

        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotTokenRecordCommand)).toBe(
            true
        )
    })

    it('retains provider usage when the admitted pipeline budget update fails', async () => {
        const { commandBus, getModelInstance, handler, query, model } = createFixture()
        query.options.resolveExecutionId = () => 'execution'
        await handler.execute(query)
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof AdmitPipelineModelCallCommand) return true
            if (command instanceof SettlePipelineModelCallCommand) throw new Error('budget unavailable')
        })
        await model.invoke('test')
        const admission = commandBus.execute.mock.calls.find(([c]) => c instanceof AdmitPipelineModelCallCommand)[0]
        const { requestId } = admission.input
        const { handleLLMTokens } = getModelInstance.mock.calls[0][2]
        await expect(handleLLMTokens({ requestId, model: 'alias', usage: { totalTokens: 12 } })).rejects.toThrow(
            'budget unavailable'
        )
        expect(query.options.usageCallback).toHaveBeenCalledTimes(1)
        expect(commandBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: expect.objectContaining({ requestId, tokenUsed: 12, originExecutionId: 'execution' })
            })
        )
    })

    it('delivers actual tokens even when the execution usage observer fails', async () => {
        const { commandBus, getModelInstance, handler, query } = createFixture()
        query.options.usageCallback = jest.fn().mockRejectedValue(new Error('execution update failed'))
        await handler.execute(query)
        const { handleLLMTokens } = getModelInstance.mock.calls[0][2]
        await expect(handleLLMTokens({ requestId: 'run', model: 'alias', usage: { totalTokens: 12 } })).rejects.toThrow(
            'execution update failed'
        )
        expect(commandBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: expect.objectContaining({ requestId: 'run', tokenUsed: 12 })
            })
        )
    })

    it('retains specialized usage for review if both observation and price resolution fail', async () => {
        const { commandBus, getModelInstance, getUsagePricingSnapshot, handler, query } = createFixture(
            [],
            AiModelTypeEnum.TTS
        )
        query.options.modelUsageCallback = jest.fn().mockRejectedValue(new Error('observer failed'))
        getUsagePricingSnapshot.mockRejectedValue(new Error('catalog down'))
        await handler.execute(query)
        const { handleModelUsage } = getModelInstance.mock.calls[0][2]
        await expect(
            handleModelUsage({ requestId: 'tts', operation: 'tts', metrics: [{ key: 'input', quantity: 5 }] })
        ).rejects.toThrow('observer failed')
        expect(commandBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: expect.objectContaining({
                    report: expect.objectContaining({ requestId: 'tts' }),
                    pricingSnapshot: expect.objectContaining({ rules: [] })
                })
            })
        )
    })

    it('does not record estimated usage in the provider billing ledger', async () => {
        const { commandBus, getModelInstance, handler, query } = createFixture()

        await handler.execute(query)
        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleLLMTokens({
            model: 'qwen3.6-plus',
            usage: { totalTokens: 120, type: 'estimated' }
        })

        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotTokenRecordCommand)).toBe(
            false
        )
    })

    it('pins each call to the execution active before asynchronous usage persistence', async () => {
        const { commandBus, getModelInstance, handler, query } = createFixture()
        let executionId = 'execution-1'
        query.options.resolveExecutionId = () => executionId
        query.options.usageCallback = async () => {
            executionId = 'execution-2'
        }
        await handler.execute(query)
        const modelOptions = getModelInstance.mock.calls[0][2]
        for (const requestId of ['request-1', 'request-2']) {
            await modelOptions.handleLLMTokens({ requestId, model: 'qwen3.6-plus', usage: { totalTokens: 120 } })
        }
        const records = commandBus.execute.mock.calls
            .map(([command]) => command)
            .filter((command): command is CopilotTokenRecordCommand => command instanceof CopilotTokenRecordCommand)
        expect(records.map((record) => [record.input.requestId, record.input.originExecutionId])).toEqual([
            ['request-1', 'execution-1'],
            ['request-2', 'execution-2']
        ])
    })

    it('records authoritative specialized-model usage through the unified model ledger', async () => {
        const { commandBus, getModelInstance, handler, modelAccess, query } = createFixture([], AiModelTypeEnum.TTS)

        await handler.execute(query)
        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleModelUsage({
            requestId: 'tts-request-1',
            model: 'provider-reported-name',
            modelType: AiModelTypeEnum.LLM,
            operation: AiModelTypeEnum.TTS,
            modality: 'audio',
            metrics: [
                {
                    key: 'input',
                    component: 'input',
                    unit: 'character',
                    quantity: 12,
                    authority: 'request'
                }
            ],
            pricingSnapshot: {
                capturedAt: '2026-08-17T00:00:00.000Z',
                rules: []
            }
        })

        const recordCommand = commandBus.execute.mock.calls
            .map(([command]) => command)
            .find((command) => command instanceof CopilotModelUsageRecordCommand) as CopilotModelUsageRecordCommand
        expect(recordCommand.input).toMatchObject({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            modelAccess,
            report: {
                requestId: 'tts-request-1',
                model: 'qwen3.6-plus',
                modelType: AiModelTypeEnum.TTS,
                operation: AiModelTypeEnum.TTS,
                modality: 'audio',
                metrics: [expect.objectContaining({ unit: 'character', quantity: 12 })]
            }
        })
    })

    it('omits explicitly unset optional defaults on repeated creation from the same saved model', async () => {
        const rules: ParameterRule[] = [
            { name: 'temperature', label: { en_US: 'Temperature' }, type: ParameterType.FLOAT, default: 0.7 }
        ]
        const { getModelInstance, handler, query } = createFixture([], AiModelTypeEnum.LLM, rules, {
            temperature: null
        })
        await handler.execute(query)
        await handler.execute(query)
        for (const [, configuration] of getModelInstance.mock.calls) {
            expect(configuration.options?.temperature).toBeUndefined()
        }
        expect(query.copilotModel.options.temperature).toBeNull()
    })

    it('resolves missing parameter defaults before creating the model instance', async () => {
        const rules: ParameterRule[] = [
            {
                name: 'temperature',
                label: { en_US: 'Temperature' },
                type: ParameterType.FLOAT,
                default: 0.7
            },
            {
                name: 'enable_thinking',
                label: { en_US: 'Thinking mode' },
                type: ParameterType.BOOLEAN,
                default: true
            }
        ]
        const { getModelInstance, handler, query } = createFixture([], AiModelTypeEnum.LLM, rules, {
            temperature: 0.3
        })

        await handler.execute(query)

        expect(query.copilotModel.options).toEqual(getModelInstance.mock.calls[0][1].options)
        expect(getModelInstance.mock.calls[0][1].options).toEqual({
            temperature: 0.3,
            enable_thinking: true
        })
    })

    it('records incomplete add-on pricing as unpriced instead of settling a partial amount', async () => {
        const { commandBus, getModelInstance, handler, query } = createFixture()
        const pricingBreakdown = [
            {
                component: 'request' as const,
                addOn: 'grounding' as const,
                quantity: 1,
                pricingStatus: 'unpriced' as const
            }
        ]

        await handler.execute(query)
        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleLLMTokens({
            model: 'qwen3.6-plus',
            usage: {
                totalTokens: 120,
                totalPrice: 0.5,
                currency: 'CNY',
                pricingStatus: 'unpriced',
                pricingBreakdown
            }
        })

        const recordCommand = commandBus.execute.mock.calls
            .map(([command]) => command)
            .find((command) => command instanceof CopilotTokenRecordCommand) as CopilotTokenRecordCommand
        expect(recordCommand.input).toMatchObject({
            tokenUsed: 120,
            priceUsed: undefined,
            pricingStatus: 'unpriced',
            pricingBreakdown
        })
    })

    it('marks predefined vision models', async () => {
        const { handler, model, query } = createFixture([ModelFeature.VISION])

        await handler.execute(query)

        const messages = [
            new HumanMessage({
                content: [{ type: 'image_url', image_url: { url: 'https://example.com/image.png' } }]
            })
        ]
        expect(prepareMessagesForModel(messages, model)).toBe(messages)
    })
})
