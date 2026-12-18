import { useEffect, useState } from 'react'
import { z } from 'zod'
import { usePanePoll } from './pane-poll'
import { trailGraphSchema, type TrailGraph } from '@xpert-ai/contracts'
import { tracePageSchema, targetResultSchema } from '../../../../../xpert-agent-execution/trace/trace.schema'
import { request, type Prefs } from './bridge'
import { appendPage, emptyTrace, type TracePage } from './trace-model'

export const readItem = async <T extends z.ZodTypeAny>(schema: T, parameters: object): Promise<z.output<T>> => {
    const response = await request('requestData', { query: { parameters } })
    return z.object({ item: schema }).parse(response).item
}
type Target = z.infer<typeof targetResultSchema>
type State = { graph?: TrailGraph; page: TracePage; target?: Target; error?: string; busy: boolean; waiting?: boolean }
const initial: State = { busy: false, page: emptyTrace }
export function useTrail(
    conversationId: string | undefined | null,
    projectId: string | null | undefined,
    prefs: Prefs,
    revision: number,
    refresh: number
) {
    const poll = usePanePoll()
    const [state, set] = useState<State>(initial)
    const [retry, setRetry] = useState(0)
    const [changingCapture, setChangingCapture] = useState(false)
    const follow = prefs.trailFollow === 'current' && !prefs.trailMessageId
    const key = JSON.stringify([
        projectId,
        conversationId,
        prefs.trailThreadId,
        prefs.trailMessageId,
        prefs.showHistory,
        follow,
        revision
    ])
    useEffect(() => {
        let active = true
        let graph: TrailGraph | undefined,
            page = emptyTrace,
            target: Target | undefined,
            lastGraph = 0,
            failures = 0
        const update = (value: State) => {
            if (active) set(value)
        }
        if (!conversationId || projectId === undefined) {
            set(initial)
            return
        }
        const scope = { projectId, conversationId, ...(prefs.trailThreadId ? { threadId: prefs.trailThreadId } : {}) }
        const load = async () => {
            if (!active) return
            let delay: number | undefined
            try {
                // The overview has no trace page to report when the recording window expires.
                if (!prefs.trailMessageId && (follow || !graph || target?.armed)) {
                    target = await readItem(targetResultSchema, { operation: 'trailTarget', ...scope }).catch(
                        (error) => {
                            if (follow) throw error
                            return undefined
                        }
                    )
                    if (!active) return
                    if (!poll.visible) {
                        delay = 0
                        return
                    }
                    if (follow && !target?.messageId) {
                        graph = undefined
                        page = emptyTrace
                        update({ ...initial, target, waiting: true })
                        delay = 1800
                        return
                    }
                }
                const messageId = prefs.trailMessageId ?? (follow ? target?.messageId : undefined)
                const threadId = prefs.trailThreadId ?? target?.threadId
                if (graph && messageId !== graph.messageId) {
                    graph = undefined
                    page = emptyTrace
                    update({ ...initial, busy: true })
                }
                const reload = !graph || Date.now() - lastGraph >= 4800
                if (!graph || reload) {
                    graph = await readItem(trailGraphSchema, {
                        operation: 'trail',
                        conversationId,
                        threadId,
                        messageId,
                        showHistory: prefs.showHistory
                    })
                    if (!active) return
                    lastGraph = Date.now()
                    if (!poll.visible) {
                        delay = 0
                        lastGraph = 0
                        return
                    }
                    update({ graph, page, target, busy: false })
                }
                if (
                    graph.layer === 'execution' &&
                    graph.threadId &&
                    graph.messageId &&
                    !graph.coverage.includes('historical') &&
                    graph.lanes.length
                ) {
                    const chunk = await readItem(tracePageSchema, {
                        operation: reload ? 'traceSnapshot' : 'traceChanges',
                        ...scope,
                        threadId: graph.threadId,
                        messageId: graph.messageId,
                        cursor: page.cursor
                    }).catch(() => ({ ...emptyTrace, unavailable: true }))
                    if (!active) return
                    page = appendPage(page, chunk)
                }
                failures = 0
                update({ graph, page, target, busy: false })
                if (page.unavailable) delay = 5000
                else if (page.more) delay = 10
                else if (graph.live) delay = page.access && (page.armed || page.cursor) ? 1000 : 5000
                else if (follow || page.access || target?.access) delay = follow ? 4000 : 15000
            } catch (e) {
                if (!active) return
                page = emptyTrace
                graph = undefined
                update({ ...initial, error: e instanceof Error ? e.message : 'Request failed' })
                delay = Math.min(30000, 2000 * 2 ** failures++)
            } finally {
                if (active && delay !== undefined) poll.schedule(load, delay)
            }
        }
        set((old) => ({ ...old, busy: true }))
        poll.schedule(load)
        return () => {
            active = false
            poll.cancel()
        }
    }, [key, refresh, retry, poll])
    const arm = async () => {
        const threadId = state.graph?.threadId ?? state.target?.threadId
        if (!threadId || changingCapture || state.busy) return
        const armed = state.target?.armed ?? state.page.armed
        setChangingCapture(true)
        try {
            z.object({ success: z.literal(true) }).parse(
                await request('executeAction', {
                    actionKey: 'act',
                    input: { type: 'traceCapture', conversationId, threadId, projectId, enabled: !armed }
                })
            )
            setRetry((n) => n + 1)
        } catch (e) {
            set((prev) => ({ ...prev, error: String(e) }))
        } finally {
            setChangingCapture(false)
        }
    }
    return { ...state, arm, changingCapture, follow }
}
