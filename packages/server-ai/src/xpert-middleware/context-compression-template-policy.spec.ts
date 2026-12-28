import { contextCompressionTemplatePolicy } from './context-compression-template-policy'
import {
    COMPRESSION_PRESERVE_THRESHOLD,
    DEFAULT_COMPRESSION_TOKEN_THRESHOLD,
    PROTECTED_USER_TURNS
} from './context-compression.shared'

function optionsPolicy() {
    if (contextCompressionTemplatePolicy.kind !== 'options') {
        throw new Error('Expected context compression options policy')
    }
    return contextCompressionTemplatePolicy
}

describe('context compression template policy', () => {
    it('exports the portable defaults for an empty configuration', () => {
        expect(optionsPolicy().exportOptions(undefined)).toStrictEqual({
            threshold: DEFAULT_COMPRESSION_TOKEN_THRESHOLD,
            preserveFraction: COMPRESSION_PRESERVE_THRESHOLD,
            enableTwoPhaseCompression: true,
            protectedUserTurns: PROTECTED_USER_TURNS
        })
    })

    it('round-trips every supported portable option', () => {
        const options = {
            threshold: 0,
            preserveFraction: 1,
            enableTwoPhaseCompression: false,
            protectedUserTurns: 0
        }

        expect(optionsPolicy().exportOptions(options)).toStrictEqual(options)
        expect(optionsPolicy().importOptions(options)).toStrictEqual(options)
    })

    it.each([
        ['threshold below zero', { threshold: -0.01 }],
        ['threshold above one', { threshold: 1.01 }],
        ['preserveFraction below zero', { preserveFraction: -0.01 }],
        ['preserveFraction above one', { preserveFraction: 1.01 }]
    ])('rejects %s', (_label, value) => {
        expect(() => optionsPolicy().exportOptions(value)).toThrow()
        expect(() => optionsPolicy().importOptions(value)).toThrow()
    })

    it.each([
        ['negative protected turns', { protectedUserTurns: -1 }],
        ['fractional protected turns', { protectedUserTurns: 1.5 }]
    ])('rejects %s', (_label, value) => {
        expect(() => optionsPolicy().exportOptions(value)).toThrow()
        expect(() => optionsPolicy().importOptions(value)).toThrow()
    })

    it('rejects non-finite ratios and unknown or private fields', () => {
        const policy = optionsPolicy()
        for (const value of [{ threshold: Number.NaN }, { preserveFraction: Number.POSITIVE_INFINITY }]) {
            expect(() => policy.exportOptions(value)).toThrow()
            expect(() => policy.importOptions(value)).toThrow()
        }

        const privateOptions = { threshold: 0.7, apiKey: 'private-secret' }
        expect(() => policy.exportOptions(privateOptions)).toThrow()
        expect(() => policy.importOptions(privateOptions)).toThrow()
    })

    it('exports only the four reusable compression settings', () => {
        const exported = optionsPolicy().exportOptions({})

        expect(Object.keys(exported).sort()).toEqual([
            'enableTwoPhaseCompression',
            'preserveFraction',
            'protectedUserTurns',
            'threshold'
        ])
    })
})
