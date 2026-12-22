jest.mock('../../sandbox/sandbox.service', () => ({ SandboxService: class SandboxService {} }))

import { LanguagesEnum } from '@xpert-ai/contracts'
import { applyAssistantMiddleware } from '@xpert-ai/plugin-sdk'
import { SandboxService } from '../../sandbox/sandbox.service'
import { blankAssistantTemplate } from './blank-assistant-template'
import { DesktopShellCapabilityProvider, SandboxToolsCapabilityProvider } from './builtin-capabilities'
import { parseCapabilityTemplateDraft } from './template-draft'

function context() {
    const template = blankAssistantTemplate([])
    return {
        template,
        draft: parseCapabilityTemplateDraft(template.export_data),
        language: LanguagesEnum.English,
        loadTemplate: jest.fn()
    }
}

function sandboxTools(...types: string[]) {
    const sandbox = {
        listProviders: jest.fn(async () => types.map((type) => ({ type }))),
        getDefaultProviderType: async () => types[0]
    }
    return { provider: new SandboxToolsCapabilityProvider(sandbox as unknown as SandboxService), sandbox }
}

describe('blank Assistant built-in capabilities', () => {
    it('enables only local shell middleware without turning on a server sandbox or bypassing approval', async () => {
        const input = context()
        const provider = new DesktopShellCapabilityProvider()
        await provider.apply(input)
        await provider.apply(input)
        expect(input.draft.nodes).toHaveLength(2)
        expect(input.draft.connections).toEqual([
            expect.objectContaining({ from: 'Agent_Assistant', to: 'Capability_DesktopShell', required: true })
        ])
        expect(input.draft.nodes[0].entity).toMatchObject({ prompt: expect.stringContaining('requests approval') })
        expect(input.draft.team.features?.sandbox?.enabled).not.toBe(true)
    })
    it('preserves the selected server and never substitutes a different server if it becomes unavailable', async () => {
        const { provider, sandbox } = sandboxTools('other-server', 'configured-sandbox')
        const input = context()
        const { team } = input.draft
        team.features = { ...team.features, sandbox: { enabled: true, provider: 'configured-sandbox' } }
        expect((await provider.check(input)).available).toBe(true)
        await provider.apply(input)
        expect(input.draft.team.features?.sandbox).toEqual({ enabled: true, provider: 'configured-sandbox' })
        expect(input.draft.nodes).toHaveLength(3)
        const restricted = { ...input, sandboxProviders: [{ type: 'other-server' }] }
        expect((await provider.check(restricted)).available).toBe(false)
        await expect(provider.apply(restricted)).rejects.toThrow()
        sandbox.listProviders.mockResolvedValue([{ type: 'other-server' }])
        expect((await provider.check(input)).available).toBe(false)
        await expect(provider.apply(input)).rejects.toThrow()
        expect(input.draft.team.features.sandbox.provider).toBe('configured-sandbox')
    })
    it('rejects local shell alone or explicitly selected without changing the draft', async () => {
        const { provider, sandbox } = sandboxTools('local-shell-sandbox')
        const input = context()
        const before = structuredClone(input.draft)
        expect((await provider.check(input)).available).toBe(false)
        await expect(provider.apply(input)).rejects.toThrow()
        expect(input.draft).toEqual(before)
        sandbox.listProviders.mockResolvedValue([{ type: 'local-shell-sandbox' }, { type: 'server' }])
        const { team } = input.draft
        team.features = { ...team.features, sandbox: { enabled: true, provider: 'local-shell-sandbox' } }
        expect((await provider.check(input)).available).toBe(false)
        await expect(provider.apply(input)).rejects.toThrow()
        expect(input.draft.team.features.sandbox.provider).toBe('local-shell-sandbox')
    })
    it('uses the same allowed server for the availability check and the draft', async () => {
        const { provider } = sandboxTools('first', 'second')
        const input = { ...context(), sandboxProviders: [{ type: 'second' }] }
        expect((await provider.check(input)).available).toBe(true)
        await provider.apply(input)
        expect(input.draft.team.features?.sandbox?.provider).toBe('second')
    })
    it('preserves disconnected same-key nodes and composes unique sandbox nodes idempotently', async () => {
        const { provider } = sandboxTools('configured-sandbox')
        const input = context()
        for (const name of ['SandboxShell', 'SandboxFile'])
            applyAssistantMiddleware(input.draft, {
                provider: name,
                key: `Capability_${name}`,
                title: 'Existing disconnected node',
                instructions: ''
            })
        input.draft.connections = []
        const original = structuredClone(input.draft.nodes)
        await provider.apply(input)
        expect(input.draft.nodes.slice(1, original.length)).toEqual(original.slice(1))
        const keys = input.draft.nodes.map(({ key }) => key)
        expect(new Set(keys).size).toBe(keys.length)
        expect(input.draft.connections.map(({ to }) => to)).toEqual([
            'Capability_SandboxShell_2',
            'Capability_SandboxFile_2'
        ])
        const composed = structuredClone(input.draft)
        await provider.apply(input)
        expect(input.draft).toEqual(composed)
    })
})
