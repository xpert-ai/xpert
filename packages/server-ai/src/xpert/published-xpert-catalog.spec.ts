import { loadPublishedXpertCatalog } from './published-xpert-catalog'

describe('published assistant catalog loading', () => {
    it('preserves order and enriches each workspace only once within a request', async () => {
        const workspace = { id: 'workspace' }
        const find = jest.fn().mockResolvedValue([
            { id: 'a', workspace },
            { id: 'b', workspace }
        ])
        const buildAccess = jest
            .fn()
            .mockResolvedValue({ workspace: { ...workspace, capabilities: { canRead: true } } })
        const items = await loadPublishedXpertCatalog(
            { find } as never,
            ['b', 'a'],
            ['workspace'],
            { buildAccess } as never,
            true
        )
        expect(items.map((item) => item.id)).toEqual(['b', 'a'])
        expect(buildAccess).toHaveBeenCalledTimes(1)
        expect(find).toHaveBeenCalledWith(
            expect.objectContaining({
                relationLoadStrategy: 'query',
                select: expect.objectContaining({ id: true, options: true })
            })
        )
        expect(find.mock.calls[0][0].select).not.toHaveProperty('graph')
        await loadPublishedXpertCatalog({ find } as never, ['a'], ['workspace'], { buildAccess } as never, true)
        expect(buildAccess).toHaveBeenCalledTimes(2)
    })
})
