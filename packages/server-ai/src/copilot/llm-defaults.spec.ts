import { FetchFrom, AiModelTypeEnum, DefaultModelRole, ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
import { assertRoleBinding, bindTeamRole, draftModelRoles, roleSnapshots, withResolvedPrimary } from './llm-defaults'
import { applicationInitializeSchema } from '../plugin-resource/application-toolsets/application-initialize.schema'
import { resolveEffectiveCopilotModel } from '../xpert-agent/effective-copilot-model'

const model = (name: string) => ({ copilotId: 'connection', model: name, modelType: AiModelTypeEnum.LLM })
const approved = (name: string) => [
    {
        id: 'connection',
        defaultModels: {
            primary: { ...model(name), options: { temperature: 0.3, api_key: 'redacted' } },
            reasoning: model('think')
        },
        providerWithModels: {
            models: ['A', 'B', 'think'].map((id) => ({
                model: id,
                model_type: AiModelTypeEnum.LLM,
                features: [],
                label: { en_US: id, zh_Hans: id },
                fetch_from: FetchFrom.CUSTOMIZABLE_MODEL,
                model_properties: {}
            }))
        }
    }
]
const roles = [DefaultModelRole.Primary, DefaultModelRole.Reasoning]
describe('LLM role bindings', () => {
    it('follows the next default, retaining independent and explicit child selections', () => {
        const draft: TXpertTeamDraft = {
            team: { id: 'team', agent: { key: 'main' }, copilotModel: model('A') },
            nodes: [],
            connections: []
        }
        bindTeamRole(draft, 'primary')
        const first = roleSnapshots(approved('A'), roles)
        const second = roleSnapshots(approved('B'), roles)
        expect(withResolvedPrimary(draft.team, first).copilotModel.model).toBe('A')
        expect(withResolvedPrimary(draft.team, second).copilotModel.model).toBe('B')
        expect(draft.team.copilotModel).toBeNull()
        const options = { xpertId: 'team', defaultModelSnapshots: second }
        expect(resolveEffectiveCopilotModel(draft.team, { key: 'child' }, options).model).toBe('B')
        expect(
            resolveEffectiveCopilotModel(draft.team, { key: 'child', copilotModel: model('A') }, options).model
        ).toBe('A')
        expect(
            resolveEffectiveCopilotModel(
                draft.team,
                { key: 'child', options: { defaultModelRole: 'reasoning' } },
                options
            ).model
        ).toBe('think')
        expect(
            resolveEffectiveCopilotModel(
                { id: 'other', copilotModel: model('A') },
                { key: 'child' },
                { ...options, primaryCopilotModel: model('B'), primaryModelSource: 'explicit' }
            ).model
        ).toBe('A')
        expect(JSON.stringify(first)).not.toContain('redacted')
        expect(roleSnapshots(approved('B'), roles, first)).toEqual(first)
        expect(() => roleSnapshots([], roles, first)).toThrow()
    })
    it('rejects unauthorized, private, incompatible and disabled defaults without substituting a model', () => {
        expect(() => roleSnapshots(approved('A'), ['secondary'])).toThrow()
        expect(() => roleSnapshots(approved('missing'), roles)).toThrow()
        expect(() => roleSnapshots([{ ...approved('A')[0], visibility: 'private' }], roles)).toThrow()
        expect(() => roleSnapshots(approved('A'), roles, undefined, [ModelFeature.TOOL_CALL])).toThrow()
    })
    it('rejects mixed bindings and clears primary relation ids on a deliberate role change', () => {
        const draft: TXpertTeamDraft = {
            team: { copilotModelId: 'fixed', agent: { key: 'main', copilotModel: model('A') } },
            nodes: [],
            connections: []
        }
        expect(() => assertRoleBinding('primary', model('A'))).toThrow()
        bindTeamRole(draft, 'reasoning')
        expect(draft.team.copilotModelId).toBeNull()
        expect(draft.team.agent.copilotModel).toBeNull()
        expect([...draftModelRoles(draft)]).toEqual(['reasoning'])
        draft.team.copilotModelId = 'stale'
        expect(() => draftModelRoles(draft)).toThrow()
    })
    it('keeps follow intent in application requests and rejects conflicting or non-LLM inputs', () => {
        const input = {
            pluginName: 'plugin',
            appName: 'application',
            operationId: 'operation',
            installationScope: 'organization',
            primaryModelRole: 'primary'
        }
        expect(applicationInitializeSchema.parse(input)).toMatchObject({ primaryModelRole: 'primary' })
        expect(applicationInitializeSchema.safeParse({ ...input, primaryModelId: 'other' }).success).toBe(false)
        expect(applicationInitializeSchema.safeParse({ ...input, primaryModelRole: 'embedding' }).success).toBe(false)
    })
})
