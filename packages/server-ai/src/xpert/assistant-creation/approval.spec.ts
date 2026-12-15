import { review } from './approval'
import { interrupt } from '@langchain/langgraph'
jest.mock('@langchain/langgraph', () => ({ interrupt: jest.fn() }))
const org = { tenantId: 't', organizationId: 'o', userId: 'u', creator: 'a', thread: 'thread' }
it('pins actor, template and effective changes before consuming a decision', async () => {
    const args = { sourceHash: 'hash', instructions: 'A', workspace: 'w' }
    const { reviewDigest } = await review(org, 'create_assistant', args)
    for (const patch of [{ sourceHash: 'other' }, { workspace: 'x' }, { instructions: 'B' }]) {
        expect(await review(org, 'create_assistant', { ...args, ...patch }, reviewDigest)).toMatchObject({
            outcome: 'review-required'
        })
    }
    expect(await review({ ...org, userId: 'v' }, 'create_assistant', args, reviewDigest)).toMatchObject({
        outcome: 'review-required'
    })
    expect(interrupt).not.toHaveBeenCalled()
    for (const type of ['reject', 'edit', 'approve']) {
        jest.mocked(interrupt).mockReturnValueOnce({ decisions: [{ type }] })
        expect(await review(org, 'create_assistant', args, reviewDigest)).toEqual(
            type === 'approve' ? undefined : { outcome: 'rejected' }
        )
    }
})
