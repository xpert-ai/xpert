/** @jest-environment jsdom */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  executionObservationRecordSchema,
  executionObservationSegmentSchema,
  executionObservationSummarySchema,
  executionObservationOverviewSchema,
  assessExecutionActivity,
  emptyObservationDisplayCounts
} from '@xpert-ai/contracts'
import { OverlapOverview } from './views/timeline/remote-components/timeline/src/trend'
import { ExecutionTrack, SummaryTrack } from './views/timeline/remote-components/timeline/src/timeline-track'
import { RecordedStatus } from './views/timeline/remote-components/timeline/src/unverified-status'
import { makeViewport } from './views/timeline/remote-components/timeline/src/timeline-layout'
import { I18nContext, i18n } from './views/timeline/remote-components/timeline/src/i18n'

jest.mock(
  '@xpert-ai/shadcn-ui',
  () => {
    const React = jest.requireActual<typeof import('react')>('react')
    return {
      Button: ({
        variant,
        size,
        ...props
      }: import('react').ComponentProps<'button'> & { variant?: string; size?: string }) =>
        React.createElement('button', props),
      Badge: ({ variant, ...props }: import('react').ComponentProps<'span'> & { variant?: string }) =>
        React.createElement('span', props)
    }
  },
  { virtual: true }
)
jest.mock('@/icons/hugeicons', () => ({ CircleHelp: () => null, CircleX: () => null }), { virtual: true })

const start = Date.parse('2026-11-01T00:00:00Z'),
  end = start + 7 * 86400000
const iso = (time: number) => new Date(time).toISOString()
const view = makeViewport(start, end, end, 1000, 0, 1368, 'UTC')
const record = executionObservationRecordSchema.parse({
  id: 'unfinished',
  assistantId: null,
  assistantName: null,
  workspaceId: null,
  workspaceName: null,
  conversationId: null,
  threadId: null,
  parentId: null,
  parentThreadId: null,
  forkedFromMessageId: null,
  title: 'Execution with unavailable evidence',
  source: null,
  recordedById: null,
  status: 'running',
  activity: {
    lastToolStartedAt: null,
    lastToolCompletedAt: null,
    lastActivityAt: null,
    lastEventAt: null,
    coverage: 'unavailable',
    waitState: null
  },
  assessment: { state: 'unverified', endAt: null },
  createdAt: iso(start),
  completedAt: null,
  elapsedTimeMs: null,
  invocationKind: null,
  endKnown: false,
  hasError: false,
  timingBasis: 'record_lifecycle',
  phasesAvailable: false
})
const render = (node: import('react').ReactNode) => {
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(createElement(I18nContext.Provider, { value: i18n('zh-Hans') }, node))
  return container
}

describe('unverified lifecycle presentation', () => {
  it('anchors an unknown end at its real creation time without inventing an interval', () => {
    const point = { ...record, createdAt: iso(start + (end - start) / 4) }
    const dom = render(createElement(ExecutionTrack, { view, records: [point], open: jest.fn() }))
    const marker = dom.querySelector<HTMLButtonElement>('button[data-unverified="true"]')!
    expect(marker.className).toContain('border-0')
    expect(marker.style.left).toBe('25%')
    expect(marker.style.width).toBe('')
    expect(marker.title).toContain('结束时间未知')
    expect(dom.querySelector('[data-testid="unverified-placeholder"]')).toBeNull()
  })
  it('does not move historical records into the visible window', () => {
    const old = { ...record, createdAt: iso(start - 30 * 86400000) }
    const panned = makeViewport(start, end, end, 8000, 4000, 1304, 'UTC')
    const dom = render(createElement(ExecutionTrack, { view: panned, records: [old], open: jest.fn() }))
    expect(dom.querySelectorAll('button')).toHaveLength(0)
  })
  it('draws only supplied real summary intervals at their proportional positions', () => {
    const overlap = [
      {
        start: iso(start + (end - start) / 4),
        end: iso(start + (end - start) / 2),
        count: 1,
        displayStatuses: { ...emptyObservationDisplayCounts(), success: 1 }
      }
    ]
    const dom = render(createElement(SummaryTrack, { view, name: 'Mixed', overlap, select: jest.fn() }))
    const bar = dom.querySelector<HTMLButtonElement>('button')!
    expect(bar.style.left).toBe('25%')
    expect(bar.style.width).toBe('25%')
    expect(dom.querySelectorAll('button')).toHaveLength(1)
    expect(
      render(createElement(SummaryTrack, { view, name: 'Unknown', overlap: [], select: jest.fn() })).querySelector(
        'button'
      )
    ).toBeNull()
  })
  it('does not use an age threshold and leaves completed records unmarked', () => {
    const recent = { ...record, id: 'recent', createdAt: iso(end - 60000) }
    const completed = {
      ...record,
      id: 'done',
      status: 'success' as const,
      endKnown: true,
      completedAt: iso(end),
      assessment: { state: 'success' as const, endAt: iso(end) }
    }
    const dom = render(createElement(ExecutionTrack, { view, records: [recent, completed], open: jest.fn() }))
    expect(dom.querySelectorAll('button[data-unverified="true"]')).toHaveLength(1)
    expect(dom.querySelector('button:not([data-unverified])')?.getAttribute('aria-label')).toContain('已完成')
  })
  it('keeps the stored status visible alongside the caveat in record views', () => {
    const dom = render(createElement(RecordedStatus, { record }))
    expect(dom.textContent).not.toContain('执行中')
    expect(dom.querySelector('span[title]')?.getAttribute('title')).toContain('执行中')
    expect(dom.textContent).toContain('状态待核实')
  })
  it('renders stale orange intervals ending at the last receipt and fresh blue intervals', () => {
    const freshTime = iso(end - 60000)
    const observed = {
      ...record,
      activity: {
        lastEventAt: null,
        lastToolStartedAt: iso(start + 60000),
        lastToolCompletedAt: iso(start + 120000),
        lastActivityAt: iso(start + 120000),
        coverage: 'partial' as const,
        waitState: null
      }
    }
    const stale = { ...observed, assessment: assessExecutionActivity(observed, end) }
    const fresh = { ...observed, id: 'fresh', activity: { ...observed.activity, lastActivityAt: freshTime } }
    const dom = render(
      createElement(ExecutionTrack, {
        view,
        records: [stale, { ...fresh, assessment: assessExecutionActivity(fresh, end) }],
        open: jest.fn()
      })
    )
    expect(dom.querySelector('button[class*="bg-warning"]')?.getAttribute('aria-label')).toContain('近期无活动')
    expect(dom.querySelector('button[class*="bg-warning"]')?.getAttribute('style')).not.toContain('width:100%')
    expect(dom.querySelector('button[class*="bg-info"]')?.getAttribute('aria-label')).toContain('执行中')
    const label = render(createElement(RecordedStatus, { record: stale }))
    expect(label.textContent).toContain('近期无活动')
    expect(label.textContent).not.toContain('执行中')
  })
  it('gives mixed summary intervals explicit status colors and accessible counts', () => {
    const displayStatuses = { ...emptyObservationDisplayCounts(), success: 2, suspected_stale: 1 }
    const dom = render(
      createElement(SummaryTrack, {
        view,
        name: 'Assistant',
        overlap: [{ start: iso(start), end: iso(start + 120000), count: 3, displayStatuses }],
        select: jest.fn()
      })
    )
    expect(dom.querySelector('button')?.title).toContain('近期无活动 1')
    expect(dom.querySelector('[class*="bg-success"]')).not.toBeNull()
    expect(dom.querySelector('[class*="bg-warning"]')).not.toBeNull()
  })
  it('renders the current assessed overlap curve', () => {
    const displayStatuses = { ...emptyObservationDisplayCounts(), suspected_stale: 47 }
    const summary = executionObservationSummarySchema.parse({
      total: 47,
      assistants: 1,
      conversations: 1,
      statuses: { running: 47, success: 0, error: 0, timeout: 0, pending: 0, interrupted: 0, unknown: 0 },
      displayStatuses,
      successRate: null,
      p50ElapsedMs: null,
      p95ElapsedMs: null,
      durationSamples: 0,
      peakOverlap: 47,
      overlap: [{ start: iso(start), end: iso(start + 120000), count: 47, displayStatuses }],
      knownIntervals: 47,
      unknownEnds: 0,
      timingBasis: 'record_lifecycle',
      phaseCoverage: 'unavailable',
      observedAt: iso(end),
      asOf: iso(end),
      usage: {
        records: 0,
        totalTokens: null,
        unpricedRecords: 0,
        currencies: [],
        basis: 'direct_execution_ledger',
        coveredExecutions: 0
      }
    })
    const data = executionObservationOverviewSchema.parse({
      query: { from: iso(start), to: iso(end) },
      summary,
      assistants: [],
      totalAssistants: 0,
      page: 1,
      pageSize: 10
    })
    const dom = render(createElement(OverlapOverview, { data, view }))
    expect(dom.querySelector('svg')).not.toBeNull()
    expect(dom.textContent).toContain('47')
    const { displayStatuses: omitted, ...incomplete } = data.summary
    expect(executionObservationOverviewSchema.safeParse({ ...data, summary: incomplete }).success).toBe(false)
  })
  it('rejects records and segments without the current activity contract', () => {
    const { activity, assessment, ...incomplete } = record
    expect(executionObservationRecordSchema.safeParse(incomplete).success).toBe(false)
    expect(executionObservationRecordSchema.safeParse({ ...incomplete, activity }).success).toBe(false)
    expect(executionObservationRecordSchema.safeParse({ ...incomplete, assessment }).success).toBe(false)
    expect(executionObservationSegmentSchema.safeParse({ start: iso(start), end: iso(end), count: 47 }).success).toBe(
      false
    )
  })
})
