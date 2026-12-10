import {
    AiModelTypeEnum,
    FetchFrom,
    ICopilotModel,
    IWFNMiddleware,
    IXpert,
    IXpertAgent,
    ProviderModel,
    TXpertTeamDraft,
    WorkflowNodeTypeEnum,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import {
    buildMiddlewareModelTargetCatalog,
    syncDraftLlmModelConfigsWithTeamSelection,
    syncPrimaryAgentModelWithTeamSelection
} from './copilot-model-sync.util'
import { resolveEffectiveCopilotModel } from '../../xpert-agent/effective-copilot-model'

describe('Assistant model inheritance during initialization', () => {
    const modelA: ICopilotModel = {
        copilotId: 'provider',
        modelType: AiModelTypeEnum.LLM,
        model: 'model-a',
        options: { temperature: 0.2 }
    }
    const modelB: ICopilotModel = { ...modelA, model: 'model-b', options: { temperature: 0.7 } }
    const copilots = [
        {
            id: 'provider',
            providerWithModels: {
                models: ['model-a', 'model-b'].map(
                    (model): ProviderModel => ({
                        model,
                        label: { en_US: model },
                        model_type: AiModelTypeEnum.LLM,
                        fetch_from: FetchFrom.CUSTOMIZABLE_MODEL,
                        model_properties: {}
                    })
                )
            }
        }
    ]
    const inheritedAgents: Array<[string, Partial<IXpertAgent>]> = [
        ['null', { copilotModel: null }],
        ['undefined', { copilotModel: undefined }],
        ['omitted', {}]
    ]

    it.each(inheritedAgents)('preserves %s primary inheritance when the Assistant model changes', (_name, fields) => {
        const team: IXpert = {
            slug: 'assistant',
            name: 'Assistant',
            type: XpertTypeEnum.Agent,
            copilotModel: modelA,
            agent: { key: 'primary', ...fields }
        }
        const before = structuredClone(team.agent)

        expect(syncPrimaryAgentModelWithTeamSelection(team, copilots)).toBe(false)
        expect(team.agent).toEqual(before)
        expect(resolveEffectiveCopilotModel(team, team.agent, {})).toEqual(modelA)

        team.copilotModel = modelB
        expect(resolveEffectiveCopilotModel(team, team.agent, {})).toEqual(modelB)
    })

    it.each(inheritedAgents)('preserves %s inheritance on team and graph Agents', (_name, fields) => {
        const agents = ['primary', 'secondary'].map((key) => ({ key, ...structuredClone(fields) }))
        const team: IXpert = {
            slug: 'assistant',
            name: 'Assistant',
            type: XpertTypeEnum.Agent,
            copilotModel: modelA,
            agent: structuredClone(agents[0]),
            agents: [structuredClone(agents[1])]
        }
        const draft: TXpertTeamDraft = {
            team,
            nodes: agents.map((entity) => ({ type: 'agent', key: entity.key, position: { x: 0, y: 0 }, entity })),
            connections: []
        }
        const before = structuredClone(draft)

        expect(syncDraftLlmModelConfigsWithTeamSelection(draft, copilots)).toBe(false)
        expect(draft).toEqual(before)

        draft.team.copilotModel = modelB
        for (const agent of [draft.team.agent, ...draft.team.agents, ...agents]) {
            expect(resolveEffectiveCopilotModel(team, agent, {})).toEqual(modelB)
        }
    })

    it('preserves explicit primary and secondary model bindings and options', () => {
        const primary: IXpertAgent = { key: 'primary', copilotModel: { ...modelB, id: 'primary-model' } }
        const secondary: IXpertAgent = { key: 'secondary', copilotModel: { ...modelA, id: 'secondary-model' } }
        const team: IXpert = {
            slug: 'assistant',
            name: 'Assistant',
            type: XpertTypeEnum.Agent,
            copilotModel: modelA,
            agent: primary,
            agents: [secondary]
        }
        const draft: TXpertTeamDraft = {
            team,
            nodes: [primary, secondary].map((entity) => ({
                type: 'agent',
                key: entity.key,
                position: { x: 0, y: 0 },
                entity
            })),
            connections: []
        }
        const before = structuredClone(draft)

        expect(syncPrimaryAgentModelWithTeamSelection(draft.team, copilots)).toBe(false)
        expect(syncDraftLlmModelConfigsWithTeamSelection(draft, copilots)).toBe(false)
        expect(draft).toEqual(before)
        draft.team.copilotModel = modelB
        expect(resolveEffectiveCopilotModel(team, primary, {})).toEqual(before.team.agent.copilotModel)
        expect(resolveEffectiveCopilotModel(team, secondary, {})).toEqual(before.team.agents[0].copilotModel)
    })

    it('initializes nested fallback and middleware LLM targets while leaving non-LLM targets unchanged', () => {
        const agent: IXpertAgent = {
            key: 'primary',
            copilotModel: null,
            options: { fallback: { enabled: true, copilotModel: null } }
        }
        const options = { model: null, nested: { copilotModel: null }, embeddingModel: null, rerankModel: null }
        const middleware: IWFNMiddleware = {
            id: 'middleware',
            key: 'middleware',
            type: WorkflowNodeTypeEnum.MIDDLEWARE,
            provider: 'Summary',
            options
        }
        const draft: TXpertTeamDraft = {
            team: {
                copilotModel: modelA,
                agent,
                features: {
                    opener: { enabled: false, message: '', questions: [] },
                    suggestion: { enabled: false, prompt: '' },
                    speechToText: { enabled: true, copilotModel: null },
                    textToSpeech: { enabled: true, copilotModel: null }
                }
            },
            nodes: [
                { type: 'agent', key: agent.key, position: { x: 0, y: 0 }, entity: agent },
                {
                    type: 'workflow',
                    key: 'middleware',
                    position: { x: 0, y: 0 },
                    entity: middleware
                }
            ],
            connections: []
        }
        const modelSchema = (modelType: AiModelTypeEnum) => ({
            type: 'object',
            'x-ui': { component: 'ai-model-select', inputs: { modelType } }
        })
        const catalog = buildMiddlewareModelTargetCatalog([
            {
                name: 'Summary',
                configSchema: {
                    type: 'object',
                    properties: {
                        model: modelSchema(AiModelTypeEnum.LLM),
                        nested: { type: 'object', properties: { copilotModel: modelSchema(AiModelTypeEnum.LLM) } },
                        embeddingModel: modelSchema(AiModelTypeEnum.TEXT_EMBEDDING),
                        rerankModel: modelSchema(AiModelTypeEnum.RERANK)
                    }
                }
            }
        ])

        expect(catalog.Summary).toEqual([
            { path: 'model', modelType: AiModelTypeEnum.LLM },
            { path: 'nested.copilotModel', modelType: AiModelTypeEnum.LLM },
            { path: 'embeddingModel', modelType: AiModelTypeEnum.TEXT_EMBEDDING },
            { path: 'rerankModel', modelType: AiModelTypeEnum.RERANK }
        ])
        expect(syncDraftLlmModelConfigsWithTeamSelection(draft, copilots, catalog)).toBe(true)
        expect(agent.copilotModel).toBeNull()
        expect(agent.options.fallback.copilotModel).toEqual(modelA)
        expect(options).toEqual({
            model: modelA,
            nested: { copilotModel: modelA },
            embeddingModel: null,
            rerankModel: null
        })
        expect(draft.team.features).toEqual({
            opener: { enabled: false, message: '', questions: [] },
            suggestion: { enabled: false, prompt: '' },
            speechToText: { enabled: true, copilotModel: null },
            textToSpeech: { enabled: true, copilotModel: null }
        })
    })
})
