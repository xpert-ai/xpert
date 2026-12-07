/** @jest-environment jsdom */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  executionObservationRecordSchema,
  assessExecutionActivity,
  emptyObservationDisplayCounts
} from '@xpert-ai/contracts'
import type { ExecutionObservationOverview } from '@xpert-ai/contracts'
import { OverlapOverview } from '../remote-components/timeline/src/trend'
import { ExecutionTrack, SummaryTrack } from '../remote-components/timeline/src/timeline-track'
import { RecordedStatus } from '../remote-components/timeline/src/unverified-status'
import { makeViewport } from '../remote-components/timeline/src/timeline-layout'
import { I18nContext, i18n } from '../remote-components/timeline/src/i18n'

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
jest.mock('lucide-react', () => ({ CircleHelp: () => null, CircleX: () => null }), { virtual: true })

const start = Date.parse('2026-11-01T00:00:00Z'),
  end = start + 7 * 86400000
const iso = (time: number) => new Date(time).toISOString()
const view = makeViewport(start, end, end, 1000, 0, 1304, 'UTC')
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
  title: 'Historical execution',
  source: null,
  recordedById: null,
  status: 'running',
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
  it('shows an evidence-free historical record as a point without inventing an end', () => {
    const before = JSON.stringify(record)
    const dom = render(createElement(ExecutionTrack, { view, records: [record], open: jest.fn() }))
    const bar = dom.querySelector('button[data-unverified="true"]')!
    expect(bar.className).toContain('rounded-full')
    expect(bar.getAttribute('style')).not.toContain('width:100%')
    expect(bar.getAttribute('title')).toContain('状态待核实')
    expect(bar.getAttribute('title')).toContain('结束时间未知')
    expect(JSON.stringify(record)).toBe(before)
  })
  it('does not use an age threshold and leaves completed records unmarked', () => {
    const recent = { ...record, id: 'recent', createdAt: iso(end - 60000) }
    const completed = { ...record, id: 'done', status: 'success' as const, endKnown: true, completedAt: iso(end) }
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
  it('labels aggregate uncertainty without inventing per-segment unfinished counts', () => {
    const dom = render(
      createElement(SummaryTrack, {
        view,
        name: 'Assistant',
        overlap: [{ start: iso(start), end: iso(end), count: 47 }],
        select: jest.fn(),
        unverified: true
      })
    )
    expect(dom.querySelector('button')).toBeNull()
  })
  it('renders stale orange intervals ending at the last receipt and fresh blue intervals', () => {
    const freshTime = iso(end - 60000)
    const observed = {
      ...record,
      activity: {
        lastToolStartedAt: iso(start + 60000),
        lastToolCompletedAt: iso(start + 120000),
        lastActivityAt: iso(start + 120000),
        coverage: 'partial' as const,
        openToolCalls: 0,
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
    expect(dom.querySelector('button[class*="bg-warning"]')?.getAttribute('aria-label')).toContain('疑似失活')
    expect(dom.querySelector('button[class*="bg-warning"]')?.getAttribute('style')).not.toContain('width:100%')
    expect(dom.querySelector('button[class*="bg-info"]')?.getAttribute('aria-label')).toContain('执行中')
    const label = render(createElement(RecordedStatus, { record: stale }))
    expect(label.textContent).toContain('疑似失活')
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
    expect(dom.querySelector('button')?.title).toContain('疑似失活 1')
    expect(dom.querySelector('[class*="bg-success"]')).not.toBeNull()
    expect(dom.querySelector('[class*="bg-warning"]')).not.toBeNull()
  })
  it('withholds an old-host overlap curve with unverified runs, then restores it with assessed data', () => {
    const legacy = {
      summary: {
        overlap: [{ start: iso(start), end: iso(end), count: 47 }],
        peakOverlap: 47,
        statuses: { running: 47 }
      }
    } as ExecutionObservationOverview
    const unavailable = render(createElement(OverlapOverview, { data: legacy, view }))
    expect(unavailable.querySelector('svg')).toBeNull()
    expect(unavailable.textContent).toContain('活动汇总不可用')
    expect(unavailable.textContent).not.toContain('47')
    const assessed = {
      ...legacy,
      summary: { ...legacy.summary, displayStatuses: { ...emptyObservationDisplayCounts(), suspected_stale: 47 } }
    }
    expect(render(createElement(OverlapOverview, { data: assessed, view })).querySelector('svg')).not.toBeNull()
    const terminalOnly = {
      ...legacy,
      summary: { ...legacy.summary, statuses: { ...legacy.summary.statuses, running: 0 } }
    }
    expect(render(createElement(OverlapOverview, { data: terminalOnly, view })).querySelector('svg')).not.toBeNull()
  })
})
