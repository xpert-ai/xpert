import { AiModelTypeEnum, defaultModelConfiguration, ICopilotModel } from '@xpert-ai/contracts'
import { GetCopilotModelContextSizeHandler } from './get-context-size.handler'
import { GetCopilotModelContextSizeQuery } from '../get-context-size.query'

describe('model capacity metadata', () => {
    const model: ICopilotModel = { copilotId: 'copilot', model: 'configured-model', modelType: AiModelTypeEnum.LLM }

    it('resolves the same custom capacity as runtime without mutating the published model', async () => {
        const queryBus = {
            execute: jest
                .fn()
                .mockResolvedValueOnce({ modelProvider: { id: 'provider-id', providerName: 'provider' } })
                .mockResolvedValueOnce({
                    getProviderModels: () => [{ model: model.model, model_properties: { context_size: 8192 } }]
                })
                .mockResolvedValueOnce([
                    {
                        modelProperties: {
                            model_configuration: {
                                ...defaultModelConfiguration(AiModelTypeEnum.LLM),
                                contextSize: 64000
                            }
                        }
                    }
                ])
        }
        const before = JSON.stringify(model)
        const handler = new GetCopilotModelContextSizeHandler(queryBus as never)
        expect(await handler.execute(new GetCopilotModelContextSizeQuery('tenant', model))).toBe(64000)
        expect(queryBus.execute.mock.calls[0][0]).toMatchObject({ tenantId: 'tenant', id: 'copilot' })
        expect(queryBus.execute.mock.calls[2][0]).toMatchObject({
            params: { modelName: model.model, modelType: AiModelTypeEnum.LLM }
        })
        expect(JSON.stringify(model)).toBe(before)
    })

    it('keeps an explicit model limit and makes no provider call', async () => {
        const queryBus = { execute: jest.fn() }
        const handler = new GetCopilotModelContextSizeHandler(queryBus as never)
        expect(
            await handler.execute(
                new GetCopilotModelContextSizeQuery('tenant', { ...model, options: { context_size: 32000 } })
            )
        ).toBe(32000)
        expect(queryBus.execute).not.toHaveBeenCalled()
    })

    it('does not invent a capacity for a missing provider', async () => {
        const handler = new GetCopilotModelContextSizeHandler({ execute: jest.fn().mockResolvedValue(null) } as never)
        expect(await handler.execute(new GetCopilotModelContextSizeQuery('tenant', model))).toBeUndefined()
    })
})
