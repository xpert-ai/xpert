import { proposeCollaboration, trial } from './collaboration'
import { ForbiddenException } from '@nestjs/common'
import { interrupt } from '@langchain/langgraph'
import type { Xpert } from '../xpert.entity'
jest.mock('@langchain/langgraph', () => ({ ...jest.requireActual('@langchain/langgraph'), interrupt: jest.fn() }))
const origin = { userId: 'u', tenantId: 't', organizationId: 'o', thread: 'thread', creator: 'main' }
const creator = {
    id: 'main',
    workspaceId: 'w',
    tenantId: 't',
    organizationId: 'o',
    name: 'parent',
    agent: { key: 'a' },
    graph: { nodes: [{ key: 'a', type: 'agent', position: { x: 1, y: 1 }, entity: { key: 'a' } }], connections: [] }
} as unknown as Xpert
const child = { ...creator, id: 'child', name: 'child', publishAt: new Date(), latest: true, version: '1' }
it('opens a fresh user conversation without carrying history or delegating automatically', () => {
    expect(trial({ id: 'id', slug: 'child' })).toBe('/chat/x/child/c')
})
it('requires approved, accessible same-workspace collaborators and only changes a draft', async () => {
    const access = { getAccessiblePublishedXpert: jest.fn().mockResolvedValue(child) }
    const store = { saveSettingsDraft: jest.fn().mockResolvedValue('next') }
    const run = (digest?: string) =>
        proposeCollaboration(origin, creator, 'child', digest, access as never, store as never)
    const preview = await run()
    expect(preview.outcome).toEqual('review-required')
    if (!('reviewDigest' in preview)) throw Error()
    jest.mocked(interrupt).mockReturnValueOnce({ decisions: [{ type: 'reject' }] })
    expect((await run(preview.reviewDigest)).outcome).toBe('rejected')
    access.getAccessiblePublishedXpert.mockResolvedValueOnce({ ...child, workspaceId: 'other' })
    await expect(run(preview.reviewDigest)).rejects.toThrow(ForbiddenException)
    expect(store.saveSettingsDraft).not.toHaveBeenCalled()
    jest.mocked(interrupt).mockReturnValueOnce({ decisions: [{ type: 'approve' }] })
    expect((await run(preview.reviewDigest)).outcome).toBe('collaboration-draft')
    expect(store.saveSettingsDraft).toHaveBeenCalledTimes(1)
    expect(creator.graph.connections).toHaveLength(0)
})
