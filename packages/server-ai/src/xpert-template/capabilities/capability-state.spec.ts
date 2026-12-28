jest.mock('@xpert-ai/server-core', () => ({ RequestContext: {} }))
jest.mock('../../sandbox/sandbox.service', () => ({ SandboxService: class {} }))
import { AiModelTypeEnum, LanguagesEnum } from '@xpert-ai/contracts'
import { blankAssistantTemplate } from './blank-assistant-template'
import { parseCapabilityTemplateDraft } from './template-draft'
import { DesktopShellCapabilityProvider } from './builtin-capabilities'
import { primaryAgent, recordCapabilityState, removeCapabilityState, updateAssistantPrompt } from './capability-state'

async function fixture() {
    const template = blankAssistantTemplate([])
    const before = parseCapabilityTemplateDraft(template.export_data)
    primaryAgent(before).entity.prompt = 'User role'
    primaryAgent(before).entity.options = { hidden: false, parallelToolCalls: true }
    const draft = structuredClone(before)
    await new DesktopShellCapabilityProvider().apply({
        draft,
        template,
        language: LanguagesEnum.English,
        loadTemplate: async () => template
    })
    recordCapabilityState(before, draft, ['desktop-shell'])
    return { before, draft }
}

describe('capability-owned configuration', () => {
    it('restores only owned changes and preserves edited instructions and unrelated nodes', async () => {
        const { before, draft } = await fixture()
        updateAssistantPrompt(draft, 'Edited role')
        draft.nodes.push({
            type: 'agent',
            key: 'Other',
            position: { x: 0, y: 0 },
            entity: { key: 'Other', name: 'other', prompt: 'keep' }
        })
        const restored = removeCapabilityState(JSON.parse(JSON.stringify(draft)))
        expect(primaryAgent(restored).entity.prompt).toBe('Edited role')
        expect(primaryAgent(restored).entity.options).toEqual(primaryAgent(before).entity.options)
        expect(restored.nodes.map((node) => node.key)).toEqual(['Agent_Assistant', 'Other'])
        expect(restored.connections).toEqual([])
    })
    it('does not erase capability nodes or edges modified in Studio', async () => {
        const { draft } = await fixture()
        const middleware = draft.nodes[1]
        if (middleware.type !== 'workflow') throw new Error('Expected middleware')
        middleware.entity.title = 'modified'
        expect(() => removeCapabilityState(draft)).toThrow()
        const { draft: connected } = await fixture()
        connected.connections.push({ key: 'custom', type: 'workflow', from: 'Other', to: connected.nodes[1].key })
        expect(() => removeCapabilityState(connected)).toThrow()
    })
    it('allows capability reads after Studio reorders middleware while preserving current agent options', async () => {
        const { draft } = await fixture()
        const state = draft.team.options?.assistantCapabilities
        if (!state?.nodes.length) throw new Error('Expected a capability node')
        const ownedKey = state.nodes[0].key
        const agent = primaryAgent(draft).entity
        agent.options = {
            ...agent.options,
            parallelToolCalls: true,
            middlewares: { ...agent.options?.middlewares, order: ['Studio_Middleware', ownedKey] }
        }

        expect(() => removeCapabilityState(draft)).toThrow()
        const restored = removeCapabilityState(draft, { allowAgentOptionsDrift: true })
        expect(primaryAgent(restored).entity.options?.parallelToolCalls).toBe(true)
        expect(primaryAgent(restored).entity.options?.middlewares?.order).toEqual(['Studio_Middleware'])
        expect(restored.nodes.map((node) => node.key)).not.toContain(ownedKey)
    })
    it('keeps generated instructions once when the user clears or rewrites their prompt', async () => {
        const { draft } = await fixture()
        const generated = draft.team.options.assistantCapabilities.instructions.trimStart()
        updateAssistantPrompt(draft, '')
        expect(primaryAgent(draft).entity.prompt).toBe(generated)
        expect(primaryAgent(removeCapabilityState(draft)).entity.prompt).toBe('')
        updateAssistantPrompt(draft, 'New')
        expect(primaryAgent(draft).entity.prompt).toBe(`New\n\n${generated}`)
    })
})

describe('voice capability ownership', () => {
    it('restores previous voice state on disable and refuses to erase a Studio edit', () => {
        const before = parseCapabilityTemplateDraft(blankAssistantTemplate([]).export_data)
        const after = structuredClone(before)
        after.team.features = {
            ...after.team.features,
            realtimeVoice: {
                enabled: true,
                voice: 'speaker',
                copilotModel: { copilotId: 'copilot', model: 'voice', modelType: AiModelTypeEnum.REALTIME }
            }
        }
        recordCapabilityState(before, after, ['realtime-voice'])
        expect(removeCapabilityState(after).team.features?.realtimeVoice).toBeUndefined()
        after.team.features.realtimeVoice.voice = 'studio-changed'
        expect(() => removeCapabilityState(after)).toThrow()
    })
})
