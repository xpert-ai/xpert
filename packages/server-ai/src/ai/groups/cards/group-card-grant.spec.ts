import { issueReviewGrant, verifyReviewGrant } from './group-card-grant'

describe('Resource review grants', () => {
    const now = 1800000000000
    const proof = JSON.stringify(['actor', 'origin', 'group', 'recipient', 'version', 'audience'])
    it('yields one stable id until the exclusive deadline', () => {
        const token = issueReviewGrant(proof, now)
        const first = verifyReviewGrant(token, proof, now)
        expect(first).toBeTruthy()
        expect(verifyReviewGrant(token, proof, now + 119999)).toBe(first)
        expect(verifyReviewGrant(token, proof, now + 120000)).toBeNull()
        expect(verifyReviewGrant(issueReviewGrant(proof, now), proof, now)).not.toBe(first)
    })
    it.each(['actor', 'origin', 'group', 'recipient', 'version', 'audience'])('binds the %s', (field) => {
        const token = issueReviewGrant(proof, now)
        expect(verifyReviewGrant(token, proof.replace(field, 'other'), now)).toBeNull()
    })
    it('rejects malformed and modified grants', () => {
        const token = issueReviewGrant(proof, now)
        for (const invalid of [
            '',
            token + '.',
            token + 'x',
            token.slice(1),
            token.replace(String(now + 120000), String(now + 240000))
        ]) {
            expect(verifyReviewGrant(invalid, proof, now)).toBeNull()
        }
    })
})
