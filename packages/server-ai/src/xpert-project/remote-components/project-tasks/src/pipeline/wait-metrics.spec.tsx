import { renderToStaticMarkup } from 'react-dom/server'
import { pipelineQueueStatistics, type PipelineHumanWaitStatistics } from '@xpert-ai/contracts'
import { pipelineTexts } from './i18n'
import { humanWaitSummary, queueComposition, waitDuration } from './wait-metrics'
import { PipelineHumanWaitMetrics } from './human-wait-statistics'
import { PipelineQueueMetrics } from './queue-statistics'

// Load the actual components directly so the test does not depend on generated brand assets.
jest.mock('@xpert-ai/shadcn-ui', () => ({
    ...jest.requireActual('@/components/ui/badge'),
    ...jest.requireActual('@/components/ui/button'),
    ...jest.requireActual('@/components/ui/card'),
    ...jest.requireActual('@/components/ui/popover'),
    ...jest.requireActual('@/components/ui/progress')
}))

const copy = { locale: 'zh-Hans', t: pipelineTexts('zh-Hans') }
const human: PipelineHumanWaitStatistics = {
    scope: 'observed_human_ready_intervals_intersecting_window',
    intervals: 0,
    ongoing: 0,
    censored: 0,
    observedNodeMs: 0,
    observedUnionMs: 0,
    coverage: { observedWindowMs: 30000, currentUntrackedNodes: 0, missingEvents: 0, invalidEvents: 0, snapshots: 3 }
}
const at = (seconds: number) => new Date(seconds * 1000).toISOString()
const windowRange = { from: at(0), to: at(30) }

describe('Dispatch wait and human attention indicators', () => {
    it('separates queued and unmeasurable records from first-dispatch timing samples', () => {
        const data = pipelineQueueStatistics(
            [
                { id: 'sent', source: 'managed_operation', createdAt: at(1), dispatchStartedAt: at(3), waiting: false },
                { id: 'pending', source: 'provider_action', createdAt: at(5), dispatchStartedAt: null, waiting: true },
                { id: 'unknown', source: 'provider_action', createdAt: at(6), dispatchStartedAt: null, waiting: false },
                { id: 'undated', source: 'provider_action', createdAt: null, dispatchStartedAt: null, waiting: false }
            ],
            windowRange,
            at(30)
        )
        expect(queueComposition(data.total)).toEqual({ dispatched: 1 / 3, queued: 1 / 3 })
        const html = renderToStaticMarkup(<PipelineQueueMetrics {...copy} data={data} />)
        expect(html).toContain('33.3%')
        expect(html).toContain('仍在排队 1')
        expect(html).toContain('未记录登记时间 1')
        expect(html).toContain('25秒')
        expect(html.match(/>2秒</g)).toHaveLength(3)
    })
    it('shows no rate or fabricated duration for an empty queue', () => {
        const data = pipelineQueueStatistics([], windowRange, at(30))
        expect(queueComposition(data.total)).toBeNull()
        const html = renderToStaticMarkup(<PipelineQueueMetrics {...copy} data={data} />)
        expect(html).toContain(copy.t.queueEmpty)
        expect(html).not.toContain('0秒')
        expect(html).not.toContain('0%')
    })
    it('shows overlapping waits against the same scale without adding ongoing and incomplete counts', () => {
        const data = { ...human, intervals: 2, ongoing: 1, censored: 1, observedNodeMs: 20000, observedUnionMs: 15000 }
        expect(humanWaitSummary(data)).toMatchObject({ overlap: 5000, empty: false, incomplete: true })
        const html = renderToStaticMarkup(<PipelineHumanWaitMetrics {...copy} data={data} />)
        expect(html).toContain('合并并行区间后减少 5秒')
        expect(html).toContain('仍在等待 1')
        expect(html).toContain('20秒')
        expect(html).toContain('15秒')
        expect(html).toContain(copy.t.humanWaitIncomplete)
    })
    it('distinguishes a measured zero from an unobserved window', () => {
        const empty = renderToStaticMarkup(<PipelineHumanWaitMetrics {...copy} data={human} />)
        expect(empty).toContain(copy.t.humanWaitEmpty)
        const noCoverage = {
            ...human,
            observedNodeMs: null,
            observedUnionMs: null,
            coverage: { ...human.coverage, observedWindowMs: 0 }
        }
        const unknown = renderToStaticMarkup(<PipelineHumanWaitMetrics {...copy} data={noCoverage} />)
        expect(unknown).toContain(copy.t.humanWaitUnknown)
        expect(unknown).not.toContain(copy.t.humanWaitEmpty)
        expect(unknown.match(/暂无数据/g)).toHaveLength(2)
    })
    it('does not infer an absence of waits when events are missing or the start is unknown', () => {
        for (const fields of [{ currentUntrackedNodes: 2 }, { missingEvents: 1 }, { invalidEvents: 1 }]) {
            const data = { ...human, coverage: { ...human.coverage, ...fields } }
            expect(humanWaitSummary(data)).toMatchObject({ empty: false, incomplete: true })
            const html = renderToStaticMarkup(<PipelineHumanWaitMetrics {...copy} data={data} />)
            expect(html).toContain(copy.t.humanWaitIncomplete)
            expect(html).not.toContain(copy.t.humanWaitEmpty)
        }
    })
    it('keeps subsecond waits and unavailable metrics distinct across locales', () => {
        expect(waitDuration(12, copy)).toContain('毫秒')
        expect(waitDuration(0, copy)).toBe('0秒')
        expect(waitDuration(64100, copy)).toBe('1分4.1秒')
        expect(waitDuration(7200000, copy)).toBe('2小时')
        const en = { locale: 'en-US', t: pipelineTexts('en-US') }
        expect(waitDuration(null, en)).toBe(en.t.unavailableMetric)
        expect(waitDuration(2500, en)).toBe('2.5s')
    })
})
