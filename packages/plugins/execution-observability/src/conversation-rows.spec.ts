/** @jest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  emptyObservationDisplayCounts,
  executionObservationQuerySchema,
  executionObservationConversationSchema,
  type ExecutionObservationConversation
} from '@xpert-ai/contracts'
import { ConversationRows } from './views/timeline/remote-components/timeline/src/conversation-rows'
import { request } from './views/timeline/remote-components/timeline/src/bridge'
import { createReadQueue } from './views/timeline/remote-components/timeline/src/read-queue'
import { makeViewport } from './views/timeline/remote-components/timeline/src/timeline-layout'
import { I18nContext, i18n } from './views/timeline/remote-components/timeline/src/i18n'

jest.mock('./views/timeline/remote-components/timeline/src/bridge', () => ({ request: jest.fn() }))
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
  '@/icons/hugeicons',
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
  assistantId: '00000000-0000-4000-8000-000000000001'
})
const view = makeViewport(Date.parse(from), Date.parse(to), Date.parse(to), 1000, 0, 1304, 'UTC')
const displayStatuses = { ...emptyObservationDisplayCounts(), success: 1 }
const item = executionObservationConversationSchema.parse({
  key: 'conversation',
  conversationId: '00000000-0000-4000-8000-000000000002',
  threadId: null,
  executionId: null,
  total: 1,
  threads: 1,
  branches: 0,
  childExecutions: 0,
  failed: 0,
  unknownEnds: 0,
  displayStatuses,
  overlap: [{ start: from, end: '2026-12-01T00:02:00Z', count: 1, displayStatuses }],
  failures: []
})

describe('current conversation summary tracks', () => {
  let container: HTMLDivElement, root: Root
  const open = jest.fn(),
    segment = jest.fn(),
    inspectRecords = jest.fn()
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    open.mockClear()
    segment.mockClear()
    inspectRecords.mockClear()
    jest.mocked(request).mockReset()
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  const render = async (value: ExecutionObservationConversation, expanded = false) => {
    await act(async () =>
      root.render(
        createElement(
          I18nContext.Provider,
          { value: i18n('zh-Hans') },
          createElement(ConversationRows, {
            item: value,
            query,
            refreshScope: 'same-window',
            view,
            expanded,
            toggle: jest.fn(),
            queued: createReadQueue(1),
            open,
            segment,
            inspectRecords
          })
        )
      )
    )
  }
  it('draws supplied summary intervals without per-row reads and opens the scoped interval list', async () => {
    await render(item)
    const bar = container.querySelector<HTMLButtonElement>('[data-testid="conversation-track"] button')!
    expect(bar).not.toBeNull()
    expect(bar.title).toContain('已完成 1')
    await act(async () => bar.click())
    expect(segment).toHaveBeenCalledWith({
      ...query,
      conversationId: item.conversationId,
      threadId: undefined,
      from: item.overlap[0].start,
      to: item.overlap[0].end,
      page: 1
    })
    expect(open).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })
  it('opens an unlinked execution directly without querying the entire Assistant', async () => {
    await render({ ...item, key: 'orphan', conversationId: null, executionId: 'orphan', threads: 0 }, true)
    const bar = container.querySelector<HTMLButtonElement>('[data-testid="conversation-track"] button')!
    await act(async () => bar.click())
    expect(open).toHaveBeenCalledWith('orphan')
    expect(segment).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })
  it('opens historical unverified records with the original filters and conversation scope', async () => {
    await render({
      ...item,
      overlap: [],
      unknownEnds: 47,
      total: 47,
      displayStatuses: { ...emptyObservationDisplayCounts(), unverified: 47 }
    })
    const bar = container.querySelector<HTMLButtonElement>('[data-testid="record-counts"]')!
    expect(bar.textContent).toContain('47')
    await act(async () => bar.click())
    expect(inspectRecords).toHaveBeenCalledWith({
      ...query,
      conversationId: item.conversationId,
      threadId: undefined,
      page: 1
    })
    expect(segment).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })
  it('opens an unlinked unverified execution directly', async () => {
    await render({
      ...item,
      conversationId: null,
      executionId: 'orphan',
      overlap: [],
      unknownEnds: 1,
      displayStatuses: { ...emptyObservationDisplayCounts(), unverified: 1 }
    })
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="record-counts"]')!.click())
    expect(open).toHaveBeenCalledWith('orphan')
    expect(inspectRecords).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })
})
