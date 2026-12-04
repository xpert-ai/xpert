import type { AgentRuntimeCapabilities } from '@xpert-ai/plugin-sdk'
import { supportsRuntimeTool } from './runtime-tool-compatibility'

const capabilities = (versions: string[]): AgentRuntimeCapabilities => ({
    recovery: 'session',
    interactions: false,
    cancellation: true,
    background: true,
    executionTools: [{ id: 'codex', versions, environments: ['computer'] }]
})

describe('Runtime CLI compatibility', () => {
    it.each(['0.159.2', '0.174.0', '0.174.9'])('accepts stable %s within the declared bounds', (version) => {
        expect(supportsRuntimeTool(capabilities(['>=0.159.2 <0.175.0']), { id: 'codex', version }, 'computer')).toBe(
            true
        )
    })
    it.each(['0.159.1', '0.175.0', '0.174.0-beta.1', 'not-a-version'])('rejects incompatible %s', (version) => {
        expect(supportsRuntimeTool(capabilities(['>=0.159.2 <0.175.0']), { id: 'codex', version }, 'computer')).toBe(
            false
        )
    })
    it('preserves exact, bounded and explicitly admitted prerelease semantics', () => {
        const tool = { id: 'codex', version: '0.174.0' }
        expect(supportsRuntimeTool(capabilities(['0.159.2']), tool, 'computer')).toBe(false)
        expect(supportsRuntimeTool(capabilities(['0.174.0']), tool, 'computer')).toBe(true)
        expect(supportsRuntimeTool(capabilities(['>=0.159.2 <0.174.0']), tool, 'computer')).toBe(false)
        expect(
            supportsRuntimeTool(
                capabilities(['>=0.174.0-beta.1 <0.174.0']),
                { ...tool, version: '0.174.0-beta.2' },
                'computer'
            )
        ).toBe(true)
    })
    it.each([[], [''], ['  '], ['invalid'], ['>=0.159.2'], ['*']].map((versions) => [versions]))(
        'does not treat missing or malformed declarations as permission: %j',
        (versions) => {
            expect(supportsRuntimeTool(capabilities(versions), { id: 'codex', version: '0.174.0' }, 'computer')).toBe(
                false
            )
        }
    )
    it('requires the declared tool and environment', () => {
        expect(supportsRuntimeTool(capabilities(['0.174.0']), { id: 'claude', version: '0.174.0' }, 'computer')).toBe(
            false
        )
        expect(supportsRuntimeTool(capabilities(['0.174.0']), { id: 'codex', version: '0.174.0' }, 'remote')).toBe(
            false
        )
        expect(
            supportsRuntimeTool(
                { ...capabilities(['0.174.0']), executionTools: [] },
                { id: 'codex', version: '0.174.0' },
                'computer'
            )
        ).toBe(false)
    })
})
