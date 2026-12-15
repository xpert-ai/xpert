import { useMiddlewareRuntimeFixture } from './middleware-runtime.test-fixture'
import {
    AiModelTypeEnum,
    AiProviderRole,
    ICopilotModel,
    IModelAccessResolution,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessSourceEnum,
    ParameterType
} from '@xpert-ai/contracts'
import { AIModelGetProviderQuery } from '../../../ai-model/queries/get-provider.query'
import { CopilotCheckLimitCommand } from '../../../copilot-user/commands/check-limit.command'
import { CopilotTokenRecordCommand } from '../../../copilot-user/commands/token-record.command'
import { ExceedingLimitException } from '../../../core/errors'
import { applicationMetrics } from '../../../metrics'

describe('AgentMiddlewareRuntimeService models', () => {
    const fixture = useMiddlewareRuntimeFixture()

    it('resolves the organization model provider connection before the tenant provider', async () => {
        const { findAllEnabledCopilotsWithoutMembership, queryBus, service } = fixture()
        findAllEnabledCopilotsWithoutMembership.mockResolvedValue([
            {
                id: 'tenant-copilot',
                role: AiProviderRole.Primary,
                organizationId: null,
                modelProvider: {
                    id: 'tenant-provider',
                    organizationId: null,
                    providerName: 'zhipuai',
                    credentials: { api_key: 'tenant-key' },
                    isValid: true
                }
            },
            {
                id: 'organization-copilot',
                role: AiProviderRole.Secondary,
                organizationId: 'org-1',
                modelProvider: {
                    id: 'organization-provider',
                    organizationId: 'org-1',
                    providerName: 'zhipuai',
                    credentials: { api_key: 'organization-key' },
                    isValid: true
                }
            }
        ])
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof AIModelGetProviderQuery) {
                return {
                    getBaseUrl: (credentials: { api_key: string }) =>
                        `https://${credentials.api_key}.example/api/paas/v4`,
                    getAuthorization: (credentials: { api_key: string }) => `Bearer ${credentials.api_key}`
                }
            }
            return undefined
        })

        const runtime = service.createScopedApi({ tenantId: 'tenant-1', organizationId: 'org-1' })
        expect(runtime.getModelProvider).toBeDefined()
        const connection = await runtime.getModelProvider?.('zhipuai')

        expect(findAllEnabledCopilotsWithoutMembership).toHaveBeenCalledWith('tenant-1', 'org-1')
        expect(connection).toEqual({
            providerScopeId: 'organization-provider',
            copilotId: 'organization-copilot',
            organizationId: 'org-1',
            provider: 'zhipuai',
            baseURL: 'https://organization-key.example/api/paas/v4',
            authorization: 'Bearer organization-key',
            resolveModelAccess: expect.any(Function),
            resolvePricingSnapshot: expect.any(Function),
            reportUsage: expect.any(Function)
        })
    })

    it('resolves provider-backed AIGC access before invocation and preserves it for usage recording', async () => {
        const { findAllEnabledCopilotsWithoutMembership, queryBus, commandBus, service, copilotUsage } = fixture()
        const modelAccess = {
            allowed: true,
            channel: ModelAccessChannelEnum.Xpert,
            billableUserId: 'billing-user-1',
            copilotId: 'organization-copilot',
            copilotModelId: 'video-model',
            provider: 'zhipuai',
            modelType: AiModelTypeEnum.VIDEO,
            model: 'video-model',
            accessSource: ModelAccessSourceEnum.Grant,
            grantId: 'grant-1',
            multiplier: 1.5,
            scope: ModelAccessOwnershipScopeEnum.Organization,
            organizationId: 'org-1'
        } satisfies IModelAccessResolution
        findAllEnabledCopilotsWithoutMembership.mockResolvedValue([
            {
                id: 'organization-copilot',
                role: AiProviderRole.Primary,
                organizationId: 'org-1',
                modelProvider: {
                    id: 'organization-provider',
                    organizationId: 'org-1',
                    providerName: 'zhipuai',
                    credentials: { api_key: 'organization-key' },
                    isValid: true
                }
            }
        ])
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof AIModelGetProviderQuery) {
                return {
                    getBaseUrl: () => 'https://api.example',
                    getAuthorization: () => 'Bearer organization-key',
                    getModelManager: () => ({
                        getUsagePricingSnapshot: jest.fn().mockReturnValue({
                            capturedAt: '2026-08-17T00:00:00.000Z',
                            rules: []
                        })
                    })
                }
            }
            return undefined
        })
        commandBus.execute.mockImplementation(async (command) => {
            if (command instanceof CopilotCheckLimitCommand) return modelAccess
            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const connection = await service.getModelProvider('zhipuai', {
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'runtime-user-1',
            xpertId: 'xpert-1',
            executionId: 'execution-1'
        })
        const access = await connection.resolveModelAccess?.({
            requestId: 'request-1',
            model: 'video-model',
            operation: 'text_to_video',
            modality: 'video',
            startedAt: '2026-08-17T00:00:00.000Z'
        })
        await connection.reportUsage(
            {
                requestId: 'request-1',
                model: 'video-model',
                modelType: AiModelTypeEnum.VIDEO,
                operation: 'text_to_video',
                modality: 'video',
                metrics: [{ unit: 'generation', quantity: 1, authority: 'provider' }]
            },
            access
        )

        const accessCommand = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof CopilotCheckLimitCommand
        )?.[0] as CopilotCheckLimitCommand
        expect(accessCommand.input).toEqual(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                userId: 'runtime-user-1',
                xpertId: 'xpert-1',
                model: 'video-model',
                modelType: AiModelTypeEnum.VIDEO
            })
        )
        expect(copilotUsage.recordModelUsage).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'billing-user-1',
                modelAccess,
                originExecutionId: 'execution-1'
            }),
            expect.objectContaining({ requestId: 'request-1' }),
            expect.any(Object)
        )
    })

    it('resolves the exact model provider connection captured by the runtime scope', async () => {
        const { findAllEnabledCopilotsWithoutMembership, queryBus, service } = fixture()
        findAllEnabledCopilotsWithoutMembership.mockResolvedValue([
            {
                id: 'organization-copilot',
                role: AiProviderRole.Primary,
                organizationId: 'org-1',
                modelProvider: {
                    id: 'organization-provider',
                    organizationId: 'org-1',
                    providerName: 'zhipuai',
                    credentials: { api_key: 'organization-key' },
                    isValid: true
                }
            },
            {
                id: 'tenant-copilot',
                role: AiProviderRole.Secondary,
                organizationId: null,
                modelProvider: {
                    id: 'captured-provider',
                    organizationId: null,
                    providerName: 'zhipuai',
                    credentials: { api_key: 'captured-key' },
                    isValid: true
                }
            }
        ])
        queryBus.execute.mockImplementation(async (query) => {
            if (query instanceof AIModelGetProviderQuery) {
                return {
                    getBaseUrl: (credentials: { api_key: string }) => `https://${credentials.api_key}.example`,
                    getAuthorization: (credentials: { api_key: string }) => `Bearer ${credentials.api_key}`
                }
            }
            return undefined
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            providerScopeId: 'captured-provider'
        })
        const connection = await runtime.getModelProvider?.('zhipuai')

        expect(connection).toEqual(
            expect.objectContaining({
                providerScopeId: 'captured-provider',
                authorization: 'Bearer captured-key'
            })
        )
    })

    it('requires a configured model provider for provider-backed tools', async () => {
        const { service } = fixture()
        const runtime = service.createScopedApi({ tenantId: 'tenant-1', organizationId: 'org-1' })
        if (!runtime.getModelProvider) {
            throw new Error('Expected the host runtime to expose model provider resolution.')
        }
        await expect(runtime.getModelProvider('zhipuai')).rejects.toThrow(/zhipuai/)
    })

    it('keeps independent observers and billing alive after an execution observer error', async () => {
        const { service, commandBus, mockCreateModelClientDependencies } = fixture()
        const { getModelInstance } = mockCreateModelClientDependencies()
        const observer = jest.fn()
        const runtime = service.createScopedApi({
            usageCallback: jest.fn().mockRejectedValue(new Error('stats unavailable'))
        })
        await runtime.createModelClient(
            { copilotId: 'copilot-1', model: 'gpt-4o-mini', modelType: AiModelTypeEnum.LLM } as ICopilotModel,
            { usageCallback: observer }
        )
        const { handleLLMTokens } = getModelInstance.mock.calls[0][2]
        await expect(
            handleLLMTokens({ model: 'gpt-4o-mini', requestId: 'native', usage: { totalTokens: 12 } })
        ).rejects.toThrow('stats unavailable')
        expect(observer).toHaveBeenCalledTimes(1)
        expect(commandBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: expect.objectContaining({ requestId: 'native', tokenUsed: 12 })
            })
        )
    })

    it('creates a model client and records token usage through the runtime facade', async () => {
        const { service, commandBus } = fixture()
        const { mockCreateModelClientDependencies } = fixture()
        const { getModelInstance, modelInstance } = mockCreateModelClientDependencies({
            parameterRules: [
                { name: 'max_tokens', label: { en_US: 'Maximum tokens' }, type: ParameterType.INT, default: 4096 },
                { name: 'temperature', label: { en_US: 'Temperature' }, type: ParameterType.FLOAT, default: 0.7 }
            ]
        })
        const usageCallback = jest.fn()
        const executionUsageCallback = jest.fn()
        const runtime = service.createScopedApi({ usageCallback: executionUsageCallback })

        const client = await runtime.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: AiModelTypeEnum.LLM,
                options: { temperature: 0.3 }
            } as ICopilotModel,
            {
                usageCallback
            }
        )

        expect(client).toBe(modelInstance)
        expect(commandBus.execute).toHaveBeenCalledWith(expect.any(CopilotCheckLimitCommand))
        expect(getModelInstance).toHaveBeenCalledWith(
            AiModelTypeEnum.LLM,
            expect.objectContaining({
                model: 'gpt-4o-mini',
                options: { temperature: 0.3, max_tokens: 4096 },
                copilot: expect.objectContaining({
                    id: 'copilot-1'
                })
            }),
            expect.objectContaining({
                modelProperties: {
                    reasoningEffort: 'medium'
                }
            })
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        const usage = {
            promptTokens: 40,
            completionTokens: 2,
            totalTokens: 42,
            totalPrice: 1.25,
            currency: 'USD',
            latency: 1200
        }

        await modelOptions.handleLLMTokens({
            model: 'gpt-4o-mini',
            requestId: 'llm-run-1',
            usage
        })

        expect(usageCallback).toHaveBeenCalledWith(usage)
        expect(executionUsageCallback).toHaveBeenCalledWith(usage)
        expect(applicationMetrics.recordLlmUsage).toHaveBeenCalledWith({
            provider: 'openai',
            model: 'gpt-4o-mini',
            inputTokens: 40,
            outputTokens: 2,
            totalTokens: 42,
            totalPrice: 1.25,
            currency: 'USD',
            responseLatencySeconds: 1.2
        })

        const tokenRecordCommand = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof CopilotTokenRecordCommand
        )?.[0] as CopilotTokenRecordCommand

        expect(tokenRecordCommand.input).toEqual(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                userId: 'user-1',
                requestId: 'llm-run-1',
                model: 'gpt-4o-mini',
                tokenUsed: 42,
                priceUsed: 1.25,
                currency: 'USD'
            })
        )
    })

    it('creates observation clients without checking or recording generation usage', async () => {
        const { service, commandBus } = fixture()
        const { mockCreateModelClientDependencies } = fixture()
        const { getModelInstance } = mockCreateModelClientDependencies()
        const usageCallback = jest.fn()
        const executionUsageCallback = jest.fn()
        const runtime = service.createScopedApi({ usageCallback: executionUsageCallback })

        await runtime.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'video-model',
                modelType: AiModelTypeEnum.VIDEO
            } as ICopilotModel,
            { purpose: 'observe', usageCallback }
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleLLMTokens({
            model: 'video-model',
            usage: { promptTokens: 5, completionTokens: 1, totalTokens: 6 }
        })

        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotCheckLimitCommand)).toBe(
            false
        )
        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotTokenRecordCommand)).toBe(
            false
        )
        expect(usageCallback).not.toHaveBeenCalled()
        expect(executionUsageCallback).not.toHaveBeenCalled()
        expect(applicationMetrics.recordLlmUsage).not.toHaveBeenCalled()
    })

    it('forwards estimated usage to execution without recording provider billing', async () => {
        const { service, commandBus } = fixture()
        const { mockCreateModelClientDependencies } = fixture()
        const { getModelInstance } = mockCreateModelClientDependencies()
        const executionUsageCallback = jest.fn()
        const runtime = service.createScopedApi({ usageCallback: executionUsageCallback })

        await runtime.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: AiModelTypeEnum.LLM
            } as ICopilotModel,
            {}
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        const usage = {
            totalTokens: 42,
            totalPrice: 0,
            currency: 'USD',
            type: 'estimated'
        }
        await modelOptions.handleLLMTokens({ model: 'gpt-4o-mini', usage })

        expect(executionUsageCallback).toHaveBeenCalledWith(usage)
        expect(applicationMetrics.recordLlmUsage).not.toHaveBeenCalled()
        expect(commandBus.execute.mock.calls.some(([command]) => command instanceof CopilotTokenRecordCommand)).toBe(
            false
        )
    })

    it('leaves application metrics to the callback for legacy direct model clients', async () => {
        const { service } = fixture()
        const { mockCreateModelClientDependencies } = fixture()
        const { getModelInstance } = mockCreateModelClientDependencies()
        const usageCallback = jest.fn()

        await service.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: AiModelTypeEnum.LLM
            } as ICopilotModel,
            { usageCallback }
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        const usage = {
            promptTokens: 40,
            completionTokens: 2,
            totalTokens: 42
        }
        await modelOptions.handleLLMTokens({ model: 'gpt-4o-mini', usage })

        expect(usageCallback).toHaveBeenCalledWith(usage)
        expect(applicationMetrics.recordLlmUsage).not.toHaveBeenCalled()
    })

    it('aborts the active model request when token recording hits an exceeding-limit error', async () => {
        const { service } = fixture()
        const { mockCreateModelClientDependencies } = fixture()
        const { getModelInstance } = mockCreateModelClientDependencies({
            tokenRecordError: new ExceedingLimitException('quota exceeded')
        })
        const abortController = new AbortController()
        jest.spyOn(abortController, 'abort')

        await service.createModelClient(
            {
                copilotId: 'copilot-1',
                model: 'gpt-4o-mini',
                modelType: AiModelTypeEnum.LLM
            } as ICopilotModel,
            {
                abortController,
                usageCallback: jest.fn()
            }
        )

        const modelOptions = getModelInstance.mock.calls[0][2]
        await modelOptions.handleLLMTokens({
            model: 'gpt-4o-mini',
            usage: {
                totalTokens: 99,
                totalPrice: 2,
                currency: 'USD'
            }
        })

        expect(abortController.abort).toHaveBeenCalledWith('quota exceeded')
    })
})
