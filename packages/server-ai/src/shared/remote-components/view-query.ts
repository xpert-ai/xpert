import { useEffect, useMemo, useState } from 'react'

const lifetime = 60_000

/** Owned by one authorized view, never shared between sessions or persisted. */
export class ViewQueryCache<T> {
    private readonly values = new Map<string, { data: T; at: number }>()
    private readonly pending = new Map<string, Promise<T>>()

    constructor(private readonly limit: number) {}

    peek(key: string) {
        const entry = this.values.get(key)
        if (!entry) return
        const age = Date.now() - entry.at
        // Allow one more interval for instant display while revalidating.
        if (age >= 0 && age < 2 * lifetime) return { data: entry.data, fresh: age < lifetime }
    }

    isPending(key: string) {
        return this.pending.has(key)
    }

    clear() {
        this.values.clear()
        this.pending.clear()
    }

    request(key: string, fetch: () => Promise<T>): Promise<T> {
        const shared = this.pending.get(key)
        if (shared) return shared
        const fresh = this.peek(key)
        if (fresh?.fresh) return Promise.resolve(fresh.data)

        const task = fetch().then(
            (data) => {
                // A cleared or replaced request must not repopulate this view.
                if (this.pending.get(key) === task) {
                    this.pending.delete(key)
                    this.values.delete(key)
                    if (this.values.size >= this.limit) this.values.delete(this.values.keys().next().value!)
                    this.values.set(key, { data, at: Date.now() })
                }
                return data
            },
            (error) => {
                if (this.pending.get(key) === task) {
                    this.pending.delete(key)
                    this.values.delete(key)
                }
                throw error
            }
        )
        this.pending.set(key, task)
        return task
    }
}

/** The cache instance and key together identify all inputs to the read. */
export function useViewQuery<T>(cache: ViewQueryCache<T>, key: string, fetch: () => Promise<T>, debounce = 0) {
    const [attempt, retry] = useState(0)
    const query = useMemo(() => ({ cache, key, cached: cache.peek(key) }), [cache, key, attempt])
    const [result, set] = useState<{ query: typeof query; data?: T; failed?: boolean; cause?: unknown }>()
    useEffect(() => {
        if (query.cached?.fresh) return
        let active = true
        const start = () => {
            void cache.request(key, fetch).then(
                (data) => active && set({ query, data }),
                (cause) => active && set({ query, failed: true, cause })
            )
        }
        const timer = debounce && !query.cached && !cache.isPending(key) ? setTimeout(start, debounce) : undefined
        if (timer === undefined) start()
        return () => {
            active = false
            clearTimeout(timer)
        }
    }, [query])
    const current = result?.query === query ? result : undefined
    return {
        data: current ? current.data : query.cached?.data,
        loading: !current && !query.cached?.fresh,
        error: current?.failed,
        cause: current?.cause,
        retry: () => retry((n) => n + 1)
    }
}
