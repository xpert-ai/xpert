import {
    AiModelTypeEnum,
    IModelAccessResolution,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessSourceEnum
} from '@xpert-ai/contracts'
import { usageAcknowledgement } from '../../../copilot-usage/model-usage/model-usage-acknowledgement'
import { CopilotGetOneQuery } from '../../../copilot/queries'
import { CopilotTokenRecordCommand } from '../token-record.command'
import { CopilotTokenRecordHandler } from './token-record.handler'

describe('CopilotTokenRecordHandler', () => {
    it.each(['original-org', null])(
        'pins both the ledger and quota delivery to the executed provider (%s)',
        async (providerOrganizationId) => {
            const copilot = {
                id: 'copilot-1',
                organizationId: 'changed-org',
                tokenBalance: 1000,
                modelProvider: { id: 'changed-provider', providerName: 'changed' }
            }
            const queryBus = { execute: jest.fn().mockResolvedValue(copilot) }
            const modelAccessService = { assertCanUseModel: jest.fn() }
            const copilotUsageService = { recordTokenUsage: jest.fn().mockResolvedValue({ recorded: true }) }
            const handler = new CopilotTokenRecordHandler(
                queryBus as never,
                modelAccessService as never,
                copilotUsageService as never,
                { t: jest.fn().mockResolvedValue('limit exceeded') } as never
            )
            await handler.execute(
                new CopilotTokenRecordCommand({
                    tenantId: 'tenant-1',
                    requestId: 'attempt-1',
                    originExecutionId: 'native-execution-1',
                    organizationId: 'runtime-org',
                    userId: 'creator-user',
                    copilotId: copilot.id,
                    model: 'executed-model',
                    modelType: AiModelTypeEnum.LLM,
                    tokenUsed: 100,
                    modelAccess: grantResolution(),
                    executionModel: {
                        id: 'alias',
                        copilotId: copilot.id,
                        providerScopeId: 'original-provider',
                        providerOrganizationId,
                        provider: 'original',
                        model: 'executed-model',
                        modelType: AiModelTypeEnum.LLM,
                        capabilities: [],
                        protocols: ['openai_chat']
                    }
                })
            )
            expect(copilotUsageService.recordTokenUsage).toHaveBeenCalledWith(
                expect.objectContaining({
                    tokenLimit: 1000,
                    userId: 'creator-user',
                    providerScopeId: 'original-provider',
                    originExecutionId: 'native-execution-1',
                    provider: 'original',
                    copilotOrganizationId: providerOrganizationId
                }),
                expect.any(Object)
            )
        }
    )

    function grantResolution(overrides: Partial<IModelAccessResolution> = {}): IModelAccessResolution {
        return {
            allowed: true,
            channel: ModelAccessChannelEnum.Xpert,
            billableUserId: 'creator-user',
            copilotId: 'copilot-1',
            copilotModelId: 'qwen3.6-plus',
            provider: 'tongyi',
            modelType: AiModelTypeEnum.LLM,
            model: 'qwen3.6-plus',
            accessSource: ModelAccessSourceEnum.Grant,
            grantId: 'grant-1',
            multiplier: 1,
            scope: ModelAccessOwnershipScopeEnum.Tenant,
            ...overrides
        }
    }

    it('records membership usage with both runtime and copilot source scopes', async () => {
        const copilot = {
            id: 'copilot-1',
            organizationId: 'copilot-org-1',
            tokenBalance: null,
            modelProvider: {
                providerName: 'tongyi'
            }
        }
        const queryBus = {
            execute: jest.fn().mockImplementation(async (query) => {
                if (query instanceof CopilotGetOneQuery) {
                    return copilot
                }
                return null
            })
        }
        const modelAccessService = {
            assertCanUseModel: jest.fn()
        }
        const copilotUsageService = {
            recordTokenUsage: jest.fn().mockResolvedValue({
                requestId: 'llm-request-1',
                recorded: true,
                ledgerIds: ['usage-ledger-1']
            })
        }
        const handler = new CopilotTokenRecordHandler(
            queryBus as never,
            modelAccessService as never,
            copilotUsageService as never,
            { t: jest.fn().mockResolvedValue('limit exceeded') } as never
        )
        const modelAccess = grantResolution()

        await handler.execute(
            new CopilotTokenRecordCommand({
                tenantId: 'tenant-1',
                requestId: 'llm-request-1',
                organizationId: 'runtime-org-1',
                userId: 'assistant-tech-user',
                xpertId: 'xpert-1',
                threadId: 'thread-1',
                copilotId: 'copilot-1',
                model: 'qwen3.6-plus',
                modelType: AiModelTypeEnum.LLM,
                modelAccess,
                tokenUsed: 100,
                priceUsed: 0.5,
                currency: 'CNY'
            })
        )

        expect(copilotUsageService.recordTokenUsage).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'runtime-org-1',
                userId: 'creator-user',
                originId: 'thread-1',
                copilotId: 'copilot-1',
                providerScopeId: 'copilot-1',
                provider: 'tongyi'
            }),
            expect.objectContaining({
                requestId: 'llm-request-1',
                model: 'qwen3.6-plus',
                modelType: AiModelTypeEnum.LLM,
                totalTokens: 100,
                priceAmount: 0.5,
                priceCurrency: 'CNY'
            })
        )
        expect(modelAccessService.assertCanUseModel).not.toHaveBeenCalled()
    })

    it('charges membership points for an organization provider with configured credentials', async () => {
        const copilot = {
            id: 'copilot-1',
            organizationId: 'org-1',
            tokenBalance: null,
            modelProvider: {
                organizationId: 'org-1',
                providerName: 'deepseek',
                credentials: { api_key: 'configured' }
            }
        }
        const queryBus = {
            execute: jest.fn().mockResolvedValue(copilot)
        }
        const modelAccess = grantResolution({
            billableUserId: 'user-1',
            copilotModelId: 'deepseek-chat',
            provider: 'deepseek',
            model: 'deepseek-chat',
            scope: ModelAccessOwnershipScopeEnum.Organization,
            organizationId: 'org-1'
        })
        const modelAccessService = {
            assertCanUseModel: jest.fn().mockResolvedValue(modelAccess)
        }
        const copilotUsageService = {
            recordTokenUsage: jest.fn().mockResolvedValue({
                requestId: 'llm-request-2',
                recorded: true,
                ledgerIds: ['usage-ledger-2']
            })
        }
        const handler = new CopilotTokenRecordHandler(
            queryBus as never,
            modelAccessService as never,
            copilotUsageService as never,
            { t: jest.fn().mockResolvedValue('limit exceeded') } as never
        )

        await handler.execute(
            new CopilotTokenRecordCommand({
                tenantId: 'tenant-1',
                requestId: 'llm-request-2',
                organizationId: 'org-1',
                userId: 'user-1',
                copilotId: 'copilot-1',
                model: 'deepseek-chat',
                modelType: AiModelTypeEnum.LLM,
                tokenUsed: 100
            })
        )

        expect(copilotUsageService.recordTokenUsage).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'user-1', copilotOrganizationId: 'org-1' }),
            expect.objectContaining({ requestId: 'llm-request-2' })
        )
        expect(modelAccessService.assertCanUseModel).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1',
            xpertId: undefined,
            copilotId: 'copilot-1',
            copilotModelId: 'deepseek-chat',
            modelType: AiModelTypeEnum.LLM
        })
    })

    it.each(['completed', 'review'])(
        'preserves %s for outboxes while enforcing live token limits',
        async (settlementStatus) => {
            const handler = new CopilotTokenRecordHandler(
                { execute: async () => ({ id: 'copilot-1', modelProvider: { providerName: 'tongyi' } }) } as never,
                {} as never,
                {
                    recordTokenUsage: async () => ({ settlementStatus, delivery: { userTokenLimitExceeded: true } })
                } as never,
                { t: async () => 'quota exceeded' } as never
            )
            const command = new CopilotTokenRecordCommand({
                tenantId: 'tenant',
                userId: 'reader',
                requestId: 'r',
                copilotId: 'copilot-1',
                model: 'qwen',
                modelType: AiModelTypeEnum.LLM,
                modelAccess: grantResolution(),
                tokenUsed: 10
            })
            await expect(handler.execute(command)).rejects.toThrow('quota exceeded')
            await expect(usageAcknowledgement(handler.execute(command))).resolves.toBe(settlementStatus)
        }
    )

    it.each(['userTokenLimitExceeded', 'organizationTokenLimitExceeded'])(
        'preserves %s from the durable settlement',
        async (flag) => {
            const handler = new CopilotTokenRecordHandler(
                { execute: async () => ({ id: 'copilot-1', modelProvider: { providerName: 'tongyi' } }) } as never,
                {} as never,
                { recordTokenUsage: async () => ({ delivery: { [flag]: true } }) } as never,
                { t: async () => 'quota exceeded' } as never
            )
            await expect(
                handler.execute(
                    new CopilotTokenRecordCommand({
                        tenantId: 'tenant',
                        userId: 'reader',
                        requestId: 'id',
                        copilotId: 'copilot-1',
                        model: 'qwen3.6-plus',
                        modelType: AiModelTypeEnum.LLM,
                        modelAccess: grantResolution(),
                        tokenUsed: 100
                    })
                )
            ).rejects.toThrow('quota exceeded')
        }
    )
})
