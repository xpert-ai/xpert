/** @jest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  executionObservationQuerySchema,
  executionObservationRecordSchema,
  executionObservationConversationSchema
} from '@xpert-ai/contracts'
import { ConversationRows } from '../remote-components/timeline/src/conversation-rows'
import { LegacyTrack } from '../remote-components/timeline/src/legacy-track'
import { request } from '../remote-components/timeline/src/bridge'
import { createReadQueue } from '../remote-components/timeline/src/read-queue'
import { makeViewport } from '../remote-components/timeline/src/timeline-layout'
import { I18nContext, i18n } from '../remote-components/timeline/src/i18n'

jest.mock('../remote-components/timeline/src/bridge', () => ({ request: jest.fn() }))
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
        React.createElement('button', props)
    }
  },
  { virtual: true }
)
jest.mock(
  'lucide-react',
  () => ({
    CircleHelp: () => null,
    ChevronDown: () => null,
    ChevronRight: () => null,
    GitBranch: () => null,
    MessageSquare: () => null
  }),
  { virtual: true }
)
const from = '2026-12-01T00:00:00Z',
  to = '2026-12-08T00:00:00Z'
const query = executionObservationQuerySchema.parse({
  from,
  to,
  assistantId: '00000000-0000-4000-8000-000000000001',
  conversationId: '00000000-0000-4000-8000-000000000002'
})
const view = makeViewport(Date.parse(from), Date.parse(to), Date.parse(to), 1000, 0, 1304, 'UTC')
const done = executionObservationRecordSchema.parse({
  id: 'done',
  assistantId: query.assistantId,
  assistantName: 'Assistant',
  workspaceId: null,
  workspaceName: null,
  conversationId: query.conversationId,
  threadId: null,
  parentId: null,
  parentThreadId: null,
  forkedFromMessageId: null,
  title: 'Completed task',
  source: null,
  recordedById: null,
  status: 'success',
  createdAt: from,
  completedAt: '2026-12-01T00:02:00Z',
  elapsedTimeMs: 120000,
  invocationKind: null,
  endKnown: true,
  hasError: false,
  timingBasis: 'record_lifecycle',
  phasesAvailable: false
})
describe('legacy timeline with incomplete activity evidence', () => {
  let container: HTMLDivElement, root: Root
  const inspect = jest.fn(),
    open = jest.fn()
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    inspect.mockClear()
    open.mockClear()
    jest
      .mocked(request)
      .mockReset()
      .mockResolvedValue({ item: { items: [done], total: 1, page: 1, pageSize: 50, asOf: to, observedAt: to } })
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  const render = async (knownCount: number, filter = query, viewport = view) => {
    await act(async () =>
      root.render(
        createElement(
          I18nContext.Provider,
          { value: i18n('zh-Hans') },
          createElement(LegacyTrack, {
            query: filter,
            refreshScope: 'same-window',
            queued: createReadQueue(1),
            view: viewport,
            total: 48,
            knownCount,
            inspect,
            open
          })
        )
      )
    )
  }
  it('retains terminal intervals in a mixed group and preserves scope and filters in bounded reads', async () => {
    await render(1)
    expect(request).toHaveBeenCalledWith(
      'requestData',
      expect.objectContaining({
        query: expect.objectContaining({
          page: 1,
          pageSize: 50,
          parameters: expect.objectContaining({
            assistantId: query.assistantId,
            conversationId: query.conversationId,
            statuses: expect.not.arrayContaining(['running'])
          })
        })
      })
    )
    const bar = container.querySelector<HTMLButtonElement>('button[aria-label*="Completed task"]')!
    expect(bar).not.toBeNull()
    expect(bar.style.width).not.toBe('100%')
    await act(async () => bar.click())
    expect(open).toHaveBeenCalledWith('done')
    const records = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('查看 48 条记录')
    )!
    await act(async () => records.click())
    expect(inspect).toHaveBeenCalledWith(query)
  })
  it('uses the lazy response sampling time for completion after a fixed display cutoff', async () => {
    const cutoff = Date.parse(from) + 60000
    await render(1, query, makeViewport(Date.parse(from), Date.parse(to), cutoff, 1000, 0, 1304, 'UTC', cutoff))
    const bar = container.querySelector<HTMLButtonElement>('button[aria-label*="Completed task"]')!
    expect(bar).not.toBeNull()
    expect(bar.style.width).not.toBe('')
    expect(parseFloat(bar.style.width)).toBeCloseTo((60000 / (Date.parse(to) - Date.parse(from))) * 100)
    await act(async () => bar.click())
    expect(open).toHaveBeenCalledWith('done')
  })
  it('keeps evidence-free groups accessible without inventing an interval or requesting terminal data', async () => {
    await render(0)
    expect(request).not.toHaveBeenCalled()
    expect(container.querySelector('[data-testid="thread-track"]')).toBeNull()
    const records = container.querySelector('button')!
    expect(records.textContent).toContain('查看 48 条记录')
    await act(async () => records.click())
    expect(inspect).toHaveBeenCalledWith(query)
  })
  it('opens a legacy orphan by execution ID without broadening the query to all Assistant records', async () => {
    const item = executionObservationConversationSchema.parse({
      key: 'orphan',
      conversationId: null,
      threadId: null,
      executionId: 'orphan',
      total: 1,
      threads: 0,
      branches: 0,
      childExecutions: 0,
      failed: 1,
      unknownEnds: 0,
      overlap: [{ start: from, end: to, count: 1 }],
      failures: []
    })
    await act(async () =>
      root.render(
        createElement(
          I18nContext.Provider,
          { value: i18n('zh-Hans') },
          createElement(ConversationRows, {
            item,
            query: { ...query, conversationId: undefined },
            refreshScope: 'same-window',
            view,
            expanded: true,
            toggle: jest.fn(),
            queued: createReadQueue(1),
            open,
            segment: inspect
          })
        )
      )
    )
    expect(request).not.toHaveBeenCalled()
    const records = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('查看 1 条记录')
    )!
    expect(records).toBeDefined()
    await act(async () => records.click())
    expect(open).toHaveBeenCalledWith('orphan')
    expect(inspect).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })
  it('honors an explicit running-only filter', async () => {
    await render(1, { ...query, statuses: ['running'] })
    expect(request).not.toHaveBeenCalled()
    expect(container.querySelectorAll('button')).toHaveLength(1)
  })
})
