import { createContext, useContext, useCallback, useEffect, useRef, useState } from 'react'
import { request } from '@xpert-ai/plugin-sdk/remote-component'
import {
    treePage,
    parseTreeState,
    type TreePage,
    type TreeParameters
} from '../../../../chat-conversation/project-tree/schema'

export interface Branch extends TreePage {
    loading: boolean
    error: string
    pages: number
    requestedCursor?: string
}
export function useTree(initialState?: string) {
    const [state, setState] = useState(() => parseTreeState(initialState))
    const [entries, setEntries] = useState<Record<string, Branch>>({})
    const cache = useRef(entries),
        generation = useRef(0)
    useEffect(
        () => () => {
            generation.current++
        },
        []
    )
    const publish = useCallback((key: string, branch: Branch) => {
        cache.current = { ...cache.current, [key]: branch }
        setEntries(cache.current)
    }, [])
    const load = useCallback(
        async (key: string, parameters: TreeParameters, more = false, retry = false) => {
            const previous = cache.current[key]
            if (previous?.loading || (previous && !more && !retry)) return
            if (more && !previous?.nextCursor) return
            const cursor = retry ? previous?.requestedCursor : more ? (previous?.nextCursor ?? undefined) : undefined
            const entry: Branch = {
                items: previous?.items ?? [],
                nextCursor: previous?.nextCursor ?? null,
                coverage: previous?.coverage,
                pages: previous?.pages ?? 0,
                loading: true,
                error: '',
                requestedCursor: cursor
            }
            const current = generation.current
            publish(key, entry)
            try {
                const result = treePage.parse(
                    await request('requestData', { query: { pageSize: 20, cursor, parameters } })
                )
                if (current !== generation.current) return
                const items = cursor
                    ? [...new Map([...entry.items, ...result.items].map((row) => [row.id, row])).values()]
                    : result.items
                const pages = cursor ? entry.pages + 1 : 1
                publish(key, { ...result, items, pages, loading: false, error: '' })
                setState((value) => ({
                    ...value,
                    pages: { ...value.pages, [key]: Math.max(value.pages[key] ?? 1, pages) }
                }))
            } catch (error) {
                if (current === generation.current)
                    publish(key, {
                        ...entry,
                        loading: false,
                        error: error instanceof Error ? error.message : 'Request failed'
                    })
            }
        },
        [publish]
    )
    const toggle = (key: string, expanded: boolean) =>
        setState((value) => ({
            ...value,
            expanded: expanded
                ? [...new Set([...value.expanded, key])].slice(-100)
                : value.expanded.filter((id) => id !== key)
        }))
    const invalidate = () => {
        generation.current++
        cache.current = {}
        setEntries({})
    }
    return { state, setState, entries, load, toggle, invalidate }
}
export type TreeController = ReturnType<typeof useTree>
export const TreeContext = createContext<TreeController | null>(null)
export function useTreeContext() {
    const value = useContext(TreeContext)
    if (!value) throw Error('Tree context unavailable')
    return value
}
