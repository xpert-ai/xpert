import { trailGraphSchema, type TrailGraph, type TrailStep } from '@xpert-ai/contracts'
import { tracePageSchema } from '../../../../../xpert-agent-execution/trace/trace.schema'
import { readItem } from './use-trail'
import type { TracePage } from './trace-model'

export type ReplyStep = Pick<TrailStep, 'kind' | 'messageId' | 'answer' | 'threadId' | 'executionId' | 'status'> &
    Partial<Pick<TrailStep, 'order' | 'title'>>
export type TurnAction = 'tree' | 'collaboration' | 'replay' | 'error'
export type TurnIntent = {
    action: 'replay' | 'error'
    conversationId: string
    threadId: string
    messageId: string
}
export type TurnSummary = {
    state: 'recorded' | 'snapshotOnly' | 'gap' | 'unavailable' | 'no_execution'
    replayable: boolean
    duration?: number
    runs?: number
}
export const isReply = (item: ReplyStep) => item.kind === 'turn' && item.answer !== undefined && !!item.messageId
export const isLiveTurn = (item: ReplyStep) => ['running', 'cancelling', 'pending', 'waiting'].includes(item.status)

export function summarizeTurn(step: ReplyStep, page: TracePage): TurnSummary {
    const timing = page.timings?.find((t) => t.id === step.executionId)
    const duration = timing && timing.end != null && timing.end >= timing.start ? timing.end - timing.start : undefined
    const events = page.access && !page.unavailable ? page.events.filter((e) => !!e.executionId) : []
    const times = events.map((e) => e.at)
    for (const run of page.timings ?? []) times.push(run.start, run.end ?? run.start)
    const replayable = events.length > 0 && times.some((at) => at !== times[0])
    return {
        replayable,
        state: page.unavailable ? 'unavailable' : page.gap ? 'gap' : replayable ? 'recorded' : 'snapshotOnly',
        runs: page.timings?.length || undefined,
        duration
    }
}

// Lifetime is limited to one discussion. Keep only display metadata,
// never raw trace pages, and deduplicate simultaneous list and leaf previews.
export function turnSummaries(
    { conversationId, threadId: defaultThread }: Pick<TrailGraph, 'conversationId'> & { threadId?: string },
    projectId: string | null
) {
    const cache = new Map<string, { until: number; result: Promise<TurnSummary> }>()
    const queue: Array<() => void> = []
    let active = 0
    const load = async (step: ReplyStep, threadId: string): Promise<TurnSummary> => {
        if (active >= 2) await new Promise<void>((resume) => queue.push(resume))
        active++
        try {
            const scope = { conversationId, threadId, messageId: step.messageId }
            // Historical replies can retain run snapshots after losing the execution link.
            if (!step.executionId) {
                const snapshot = await readItem(trailGraphSchema, { operation: 'trail', ...scope })
                return snapshot.lanes.length
                    ? { state: 'snapshotOnly', runs: snapshot.lanes.length, replayable: false }
                    : { state: 'no_execution', replayable: false }
            }
            const page = await readItem(tracePageSchema, {
                operation: 'traceSnapshot',
                projectId,
                ...scope,
                cursor: 0
            })
            return summarizeTurn(step, page)
        } catch {
            return { state: 'unavailable', replayable: false }
        } finally {
            active--
            queue.shift()?.()
        }
    }
    return (step: ReplyStep) => {
        const threadId = step.threadId ?? defaultThread
        if (!threadId || !isReply(step))
            return Promise.resolve<TurnSummary>({ state: 'no_execution', replayable: false })
        const key = JSON.stringify([threadId, step.messageId, step.executionId, step.status])
        const entry = cache.get(key)
        if (entry && entry.until > Date.now()) return entry.result
        const result = load(step, threadId)
        cache.set(key, { result, until: Date.now() + (isLiveTurn(step) ? 3000 : 30000) })
        return result
    }
}
