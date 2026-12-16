import { useEffect, useMemo, useRef, useState } from 'react'
import { scopedRequest } from '@xpert-ai/plugin-sdk/remote-component'
import { readActivity, snapshot, type Options, type Snapshot } from './model'

export type ActivityRequest = {
    page: number
    search: string
    selectionId?: string
    parameters: Pick<Options, 'scope' | 'filter' | 'role'> & { mode: 'current' | 'history' }
}
type FeedState = {
    query: ActivityRequest
    data?: Snapshot & { controlHostId?: string }
    failed?: boolean
    refreshing?: boolean
}

type SavedList = {
    key: string
    data: NonNullable<FeedState['data']>
    due: number
    expires: number
    signature: string
    unchanged: number
}
type PendingList = { key: string; request: ReturnType<typeof readActivity> }

// Only an actual change in work should speed polling back up. Observation times
// and the advancing end of an open interval are sampling metadata.
function signature({ items, total, active, attention, unknown, incomplete, limited }: Snapshot) {
    return JSON.stringify({ items, total, active, attention, unknown, incomplete, limited }, (key, value) =>
        key === 'endAt' || key === 'observedAt' ? undefined : value
    )
}

export function useActivityFeed(query: ActivityRequest, personal: boolean) {
    const [state, setState] = useState<FeedState>()
    // One recent list per scope, owned by this mounted View. A host/scope revision remounts Center.
    const lists = useRef(new Map<Options['scope'], SavedList>())
    const pending = useRef(new Map<Options['scope'], PendingList>())
    const key = JSON.stringify([personal, query])
    const saved = useMemo(() => {
        const list = lists.current.get(query.parameters.scope)
        return list?.key === key && list.expires > Date.now() ? list : undefined
    }, [key, query])
    const [paused, setPaused] = useState(false)
    const [visible, setVisible] = useState(false)
    const shown = useRef(false)
    const pausedRef = useRef(false)
    const lastSearch = useRef(query.search)
    const commands = useRef<{ refresh: () => void; schedule: () => void }>()
    useEffect(() => {
        let intersecting = typeof IntersectionObserver === 'undefined'
        function visibility() {
            shown.current = !document.hidden && intersecting
            setVisible(shown.current)
            commands.current?.schedule()
        }
        const observer =
            typeof IntersectionObserver !== 'undefined'
                ? new IntersectionObserver((entries) => {
                      intersecting = entries[entries.length - 1]?.isIntersecting ?? false
                      visibility()
                  })
                : undefined
        observer?.observe(document.documentElement)
        document.addEventListener('visibilitychange', visibility)
        visibility()
        return () => {
            observer?.disconnect()
            document.removeEventListener('visibilitychange', visibility)
        }
    }, [])

    useEffect(() => {
        let disposed = false
        let reading = false
        let timer: number | undefined
        let previous = saved?.signature
        let unchanged = saved?.unchanged ?? 0
        let failures = 0
        const typing = query.search && lastSearch.current !== query.search
        lastSearch.current = query.search
        let due = saved?.due ?? Date.now() + (typing ? 260 : 0)
        const live = query.parameters.mode === 'current'
        const scope = query.parameters.scope
        const send = scopedRequest()
        function schedule() {
            clearTimeout(timer)
            if (disposed || !shown.current || reading || !Number.isFinite(due)) return
            if ((previous !== undefined || failures) && pausedRef.current) return
            timer = window.setTimeout(() => void run(), Math.max(0, due - Date.now()))
        }
        async function run(manual = false) {
            if (disposed || reading || !shown.current) return
            clearTimeout(timer)
            reading = true
            if (manual) setState((s) => ({ query, data: s?.query === query ? s.data : saved?.data, refreshing: true }))
            let flight = pending.current.get(scope)
            try {
                if (flight?.key !== key) {
                    flight = { key, request: readActivity(send, query, personal) }
                    pending.current.set(scope, flight)
                }
                const reply = await flight.request
                // A late response can populate its own tab, but never overwrite a newer
                // query for that tab or change the visible list after switching away.
                if (disposed && pending.current.get(scope) !== flight) return
                const data = snapshot.parse(reply.value).item
                failures = 0
                const next = live ? signature(data) : ''
                unchanged = next === previous ? unchanged + 1 : 0
                previous = next
                const delay = !data.active || unchanged >= 2 ? 30000 : unchanged ? 20000 : 10000
                due = live ? Date.now() + delay : Infinity
                // A personal Cloud read may include other Assistants. The ChatKit
                // session that checks and submits controls is bound to this host.
                const result = reply.personal ? { ...data, controlHostId: data.host.id } : data
                if (!data.global) {
                    lists.current.clear()
                    pending.current.clear()
                } else if (!data.canReadProjects) {
                    lists.current.delete('projects')
                    pending.current.delete('projects')
                }
                if (data.global && !query.selectionId && (scope === 'mine' || data.canReadProjects)) {
                    lists.current.set(scope, {
                        key,
                        data: result,
                        due,
                        expires: Date.now() + 30000,
                        signature: next,
                        unchanged
                    })
                }
                if (!disposed) setState({ query, data: result })
            } catch {
                if (disposed && pending.current.get(scope) !== flight) return
                // A denial and a transport failure may be indistinguishable in the host.
                // Discard protected content rather than keeping a stale actionable view.
                lists.current.clear()
                pending.current.clear()
                if (disposed) return
                setState({ query, failed: true })
                due = live ? Date.now() + Math.min(60000, 10000 * 2 ** Math.min(3, failures++)) : Infinity
            } finally {
                if (pending.current.get(scope) === flight) pending.current.delete(scope)
                reading = false
                schedule()
            }
        }
        commands.current = { refresh: () => void run(true), schedule }
        schedule()
        return () => {
            disposed = true
            clearTimeout(timer)
            commands.current = undefined
        }
    }, [query, personal, key, saved])

    const current: FeedState | undefined = state?.query === query ? state : saved && { query, data: saved.data }
    const previous = state?.query.parameters
    const counts =
        current?.data ??
        (previous?.scope === query.parameters.scope &&
        previous.role === query.parameters.role &&
        previous.mode === query.parameters.mode
            ? state?.data
            : undefined)
    return {
        data: current?.data,
        counts,
        // Keep navigation stable while changing filters. A new host gets a new Center.
        header: current?.data ?? state?.data,
        failed: !!current?.failed,
        refreshing: !!current?.refreshing,
        visible,
        paused,
        refresh: () => commands.current?.refresh(),
        toggle: () => {
            pausedRef.current = !pausedRef.current
            setPaused(pausedRef.current)
            commands.current?.schedule()
        }
    }
}
