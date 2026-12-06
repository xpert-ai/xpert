import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '@xpert-ai/plugin-sdk/remote-component'
import { conversations, type Conversation } from './model'

export interface ConversationPage {
    items: Conversation[]
    total: number
    page: number
    loading: boolean
    error: string
    requestedPage: number
}

export function useConversations(failure: string) {
    const [entries, setEntries] = useState<Record<string, ConversationPage>>({})
    const cache = useRef(entries)
    const generation = useRef(0)
    useEffect(
        () => () => {
            generation.current++
        },
        []
    )
    const publish = useCallback((id: string, entry: ConversationPage) => {
        cache.current = { ...cache.current, [id]: entry }
        setEntries(cache.current)
    }, [])
    const load = useCallback(
        async (id: string, page = 1, retry = false) => {
            const previous = cache.current[id]
            if (previous?.loading || (!retry && previous && previous.requestedPage >= page)) return
            const current = generation.current
            const entry: ConversationPage = {
                items: previous?.items ?? [],
                total: previous?.total ?? 0,
                page: previous?.page ?? 0,
                requestedPage: page,
                loading: true,
                error: ''
            }
            publish(id, entry)
            try {
                const response = conversations.parse(
                    await request('requestData', {
                        query: { page, pageSize: 20, parameters: { operation: 'conversations', projectId: id } }
                    })
                )
                if (generation.current !== current) return
                const items =
                    page === 1
                        ? response.items
                        : [...new Map([...entry.items, ...response.items].map((row) => [row.id, row])).values()]
                publish(id, { ...entry, items, total: response.total, page, loading: false })
            } catch (reason) {
                if (generation.current === current)
                    publish(id, { ...entry, loading: false, error: reason instanceof Error ? reason.message : failure })
            }
        },
        [failure, publish]
    )
    const invalidate = useCallback(() => {
        generation.current++
        cache.current = {}
        setEntries({})
    }, [])
    return { entries, load, invalidate }
}
