import { builtinCliModelProfiles, builtinCliTools } from '@xpert-ai/cli-model-profiles'
import { projectCodingTools, codingToolProtocols } from './coding-tool-catalog'
import { executionPolicySchema, parseExecutionPolicy } from './execution-policy'

describe('public CLI directory', () => {
    it('uses effective policy order and only exposes public fields', () => {
        const items = projectCodingTools(parseExecutionPolicy({}), builtinCliModelProfiles)
        expect(items.map((t) => t.id)).toEqual(builtinCliTools.map((t) => t.id))
        expect(items.map((t) => t.id)).toEqual(['codex', 'opencode', 'aider', 'claude', 'qwen', 'kimi', 'codebuddy'])
        expect(items.filter((t) => t.nativeLoginSupported).map((t) => t.id)).toEqual(['codex'])
        expect(items.filter((t) => !t.backgroundSupported).map((t) => t.id)).toEqual(['aider'])
        for (const item of items) {
            expect(item.profileKnown).toBe(true)
            expect(item.iconDataUrl).toMatch(/^data:image\/(?:png|svg\+xml);base64,[\w+/]+=*$/)
            expect(Buffer.from(item.iconDataUrl!.split(',')[1], 'base64').length).toBeLessThanOrEqual(32 * 1024)
            expect(Object.keys(item).sort()).toEqual([
                'backgroundSupported',
                'displayName',
                'iconDataUrl',
                'id',
                'nativeLoginSupported',
                'profileKnown',
                'version'
            ])
        }
    })
    it('preserves native adapters that use interactive login without a structured protocol', () => {
        const cli = builtinCliModelProfiles.get('codex')!
        const { loginProtocol, ...native } = cli.native!
        expect(loginProtocol).toBeDefined()
        expect(codingToolProtocols({ ...cli, native }, '0.174.0').nativeLoginSupported).toBe(true)
        expect(codingToolProtocols({ ...cli, native }, '0.0.1').nativeLoginSupported).toBe(false)
    })

    it('does not guess aliases or grant protocols to unsupported versions', () => {
        const tools = ['codex-computer', 'codex'].map((id) => ({ id, version: '0.0.1', executable: '/private/tool' }))
        const items = projectCodingTools({ tools }, builtinCliModelProfiles)
        expect(items).toEqual([
            {
                id: 'codex-computer',
                displayName: 'codex-computer',
                version: '0.0.1',
                profileKnown: false,
                nativeLoginSupported: false,
                backgroundSupported: false
            },
            expect.objectContaining({
                id: 'codex',
                profileKnown: true,
                nativeLoginSupported: false,
                backgroundSupported: false
            })
        ])
        expect(JSON.stringify(items)).not.toContain('/private')
        expect(projectCodingTools({ tools: [] }, builtinCliModelProfiles)).toEqual([])
        expect(executionPolicySchema.safeParse({ tools: [] }).success).toBe(false)
        expect(executionPolicySchema.safeParse({ tools: [tools[0], tools[0]] }).success).toBe(false)
    })
})
