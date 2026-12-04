import { supportsCliVersion } from './cli-version-compatibility'

describe('bounded CLI compatibility', () => {
    it.each(['0.174.0', '0.174.9', '0.174.999'])('admits stable %s within a version line', (version) => {
        expect(supportsCliVersion(['0.159.2', '>=0.174.0 <0.175.0'], version)).toBe(true)
    })
    it.each(['0.159.1', '0.159.3', '0.173.9', '0.175.0', '1.0.0', '0.174.1-beta.1'])(
        'rejects %s outside the qualified versions',
        (version) => expect(supportsCliVersion(['0.159.2', '>=0.174.0 <0.175.0'], version)).toBe(false)
    )
    it.each([
        '0.174.1',
        '=0.174.1',
        '~0.174.0',
        '^0.174.0',
        '0.174.x',
        '0.174.0 - 0.174.9',
        '0.159.2 || >=0.174.0 <0.175.0'
    ])('supports finite SemVer syntax %s', (range) => expect(supportsCliVersion([range], '0.174.1')).toBe(true))
    it.each(['', ' ', '*', '>=0.159.2', '<0.175.0', 'invalid', '>=0.174.0 <0.175.0 || >=1', '0.174.0 || *'])(
        'rejects malformed or unbounded alternatives: %s',
        (range) => expect(supportsCliVersion([range], '0.174.0')).toBe(false)
    )
    it('does not ignore an invalid alternative beside a valid one', () => {
        expect(supportsCliVersion(['0.174.0', '*'], '0.174.0')).toBe(false)
        expect(supportsCliVersion([], '0.174.0')).toBe(false)
        expect(supportsCliVersion(undefined, '0.174.0')).toBe(false)
    })
    it('keeps concrete versions and prerelease admission separate from ranges', () => {
        expect(supportsCliVersion(['>=0.0.0 <1.0.0'], '0.174.0')).toBe(true)
        expect(supportsCliVersion(['>=0.0.0-0 <1.0.0 || >=0.0.0 <2.0.0'], '0.174.0')).toBe(true)
        expect(supportsCliVersion(['>=0.174.1-beta.1 <0.174.1'], '0.174.1-beta.2')).toBe(true)
        expect(supportsCliVersion(['>=0.174.1-beta.1 <0.175.0'], '0.174.2-beta.1')).toBe(false)
        expect(supportsCliVersion(['>=0.174.0 <0.175.0'], '>=0.174.0')).toBe(false)
        expect(supportsCliVersion(['>=0.174.0 <0.175.0'], 'not-a-version')).toBe(false)
    })
    it('honors exclusive bounds and rejects an empty interval', () => {
        expect(supportsCliVersion(['>0.174.0 <=0.174.2'], '0.174.0')).toBe(false)
        expect(supportsCliVersion(['>0.174.0 <=0.174.2'], '0.174.2')).toBe(true)
        expect(supportsCliVersion(['>=0.175.0 <0.174.0'], '0.174.0')).toBe(false)
    })
})
