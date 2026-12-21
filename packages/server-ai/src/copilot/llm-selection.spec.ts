import { AiModelTypeEnum, DefaultModelRole, FetchFrom } from '@xpert-ai/contracts'
import { findAvailableLlmSelection, findDefaultLlmSelection, type AvailableLlmCopilot } from './llm-selection'

describe('role selection in the governed LLM catalog', () => {
    const binding = { copilotId: 'one', model: 'chat', modelType: AiModelTypeEnum.LLM, options: { temperature: 0.2 } }
    const reasoning = { ...binding, model: 'think' }
    const entry: AvailableLlmCopilot = {
        id: 'one',
        defaultModels: { primary: binding, reasoning },
        providerWithModels: {
            models: [binding, reasoning].map(({ model }) => ({
                model,
                model_type: AiModelTypeEnum.LLM,
                label: { en_US: model, zh_Hans: model },
                fetch_from: FetchFrom.CUSTOMIZABLE_MODEL,
                model_properties: {}
            }))
        }
    }

    it('uses the selected role and isolates tuning parameters between callers', () => {
        const selected = findDefaultLlmSelection([entry], DefaultModelRole.Reasoning)
        expect(selected).toEqual(reasoning)
        expect(selected?.options).not.toBe(reasoning.options)
        expect(findDefaultLlmSelection([entry])).toEqual(binding)
        expect(findDefaultLlmSelection([entry], DefaultModelRole.Secondary)).toBeNull()
    })
    it('does not choose a different role or a matching model from another connection', () => {
        const other = { ...entry, id: 'two', defaultModels: undefined }
        expect(findDefaultLlmSelection([{ ...entry, providerWithModels: { models: [] } }, other])).toBeNull()
        expect(
            findDefaultLlmSelection([{ ...entry, defaultModels: { primary: { ...binding, copilotId: 'two' } } }, other])
        ).toBeNull()
        expect(
            findDefaultLlmSelection([{ ...entry, defaultModels: { embedding: binding } }], DefaultModelRole.Embedding)
        ).toBeNull()
    })
    it('does not promote a personal choice or a historic connection role to a shared default', () => {
        const personal: AvailableLlmCopilot = { ...entry, visibility: 'private' }
        expect(findAvailableLlmSelection([personal], binding)).toEqual(binding)
        expect(findDefaultLlmSelection([personal])).toBeNull()
        expect(
            findDefaultLlmSelection([{ ...entry, defaultModels: undefined, role: 'primary', copilotModel: binding }])
        ).toBeNull()
    })
})
