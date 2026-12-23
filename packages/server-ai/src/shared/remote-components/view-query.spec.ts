import { ViewQueryCache } from './view-query'

describe('view-scoped reads', () => {
    afterEach(() => {
        jest.restoreAllMocks()
    })

    it('reuses empty results until expiry, then serves them during a single refresh', async () => {
        const clock = jest.spyOn(Date, 'now').mockReturnValue(0)
        const cache = new ViewQueryCache<string[]>(2)
        const load = jest.fn(async (): Promise<string[]> => [])
        await cache.request('users', load)
        clock.mockReturnValue(59_999)
        expect(await cache.request('users', load)).toEqual([])
        expect(load).toHaveBeenCalledTimes(1)
        clock.mockReturnValue(60_000)
        const refresh = cache.request('users', load)
        expect(cache.request('users', load)).toBe(refresh)
        expect(cache.peek('users')).toEqual({ data: [], fresh: false })
        await refresh
        expect(load).toHaveBeenCalledTimes(2)
        expect(cache.peek('users')?.fresh).toBe(true)
        clock.mockReturnValue(180_000)
        expect(cache.peek('users')).toBeUndefined()
    })

    it('keeps scopes separate and drops the oldest query at capacity', async () => {
        const cache = new ViewQueryCache<number>(2)
        await cache.request('users:0', async () => 1)
        await cache.request('groups:0', async () => 2)
        await cache.request('users:10', async () => 3)
        expect(cache.peek('users:0')).toBeUndefined()
        expect(cache.peek('groups:0')?.data).toBe(2)
        expect(cache.peek('users:10')?.data).toBe(3)
        expect(new ViewQueryCache<number>(2).peek('groups:0')).toBeUndefined()
    })

    it('ignores a late response from before invalidation', async () => {
        const cache = new ViewQueryCache<string>(1)
        let resolve!: (value: string) => void
        const first = cache.request('query', () => new Promise((done) => (resolve = done)))
        cache.clear()
        await cache.request('query', async () => 'current')
        resolve('outdated')
        await first
        expect(cache.peek('query')?.data).toBe('current')
    })

    it('evicts data after a failed refresh and allows retry', async () => {
        const clock = jest.spyOn(Date, 'now').mockReturnValue(0)
        const cache = new ViewQueryCache<string>(1)
        await cache.request('query', async () => 'old')
        clock.mockReturnValue(60_000)
        await expect(cache.request('query', () => Promise.reject(new Error('denied')))).rejects.toThrow('denied')
        expect(cache.peek('query')).toBeUndefined()
        expect(await cache.request('query', async () => 'new')).toBe('new')
    })
})
