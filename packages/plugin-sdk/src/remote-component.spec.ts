/** @jest-environment jsdom */
import { connect, request, scopedRequest, saveViewState, type RemoteComponentInit } from './remote-component'
import type { XpertViewQuery } from '@xpert-ai/contracts'

const channel = 'xpertai.remote_component'
function message(type: string, body: object = {}) {
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window.parent,
      data: { channel, protocolVersion: 1, instanceId: 'view', type, ...body }
    })
  )
}

describe('remote component browser transport', () => {
  let close: () => void
  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(window.parent, 'postMessage').mockImplementation(() => {})
  })
  afterEach(() => {
    close()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('restores host state and forwards a changed query without invalidating the business scope', () => {
    const init = jest.fn()
    close = connect(init, jest.fn())
    message('init', { scopeRevision: 1, viewState: { expanded: ['branch'] }, initialQuery: { selectionId: 'a' } })
    expect(init).toHaveBeenLastCalledWith(expect.objectContaining({ viewState: { expanded: ['branch'] } }), true)
    saveViewState({ expanded: ['branch', 'child'] })
    expect(window.parent.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'saveViewState',
        instanceId: 'view',
        scopeRevision: 1,
        state: { expanded: ['branch', 'child'] }
      }),
      '*'
    )
    message('init', { scopeRevision: 1, initialQuery: { selectionId: 'b' } })
    expect(init).toHaveBeenLastCalledWith(expect.objectContaining({ initialQuery: { selectionId: 'b' } }), false)
    message('init', { scopeRevision: 1, locale: 'zh-Hans' })
    message('init', { scopeRevision: 1, initialQuery: { selectionId: 'b' }, locale: 'zh-Hans' })
    expect(init).toHaveBeenLastCalledWith({ locale: 'zh-Hans' }, false)
  })

  it('passes host appearance to the UI and correlates replies to the active invocation', async () => {
    const init = jest.fn()
    close = connect(init, jest.fn())
    const theme = { mode: 'dark', density: 'compact', tokens: { fontSize: 14 } }
    message('init', { scopeRevision: 1, locale: 'zh-Hans', theme })
    expect(init).toHaveBeenCalledWith({ locale: 'zh-Hans', theme }, true)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    const pending = request('requestData', { query: {} })
    const calls = jest.mocked(window.parent.postMessage).mock.calls
    const { requestId } = calls[calls.length - 1][0]
    message('data', { requestId, protocolVersion: 2, data: 'unsupported protocol' })
    message('data', { requestId, instanceId: 'other', data: 'wrong instance' })
    message('data', { requestId, scopeRevision: 0, data: 'old scope' })
    message('data', { requestId, scopeRevision: 1, data: null })
    await expect(pending).resolves.toBeNull()
  })

  it('correlates requests when the secure-context UUID API is unavailable', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })
    try {
      close = connect(jest.fn(), jest.fn())
      message('init', { scopeRevision: 1 })
      const pending = request('requestData', { query: {} })
      const requestId = jest.mocked(window.parent.postMessage).mock.calls.at(-1)?.[0].requestId
      expect(requestId).toMatch(/^[0-9a-f-]{36}$/)
      message('data', { requestId, scopeRevision: 1, data: { rows: [] } })
      await expect(pending).resolves.toEqual({ rows: [] })
    } finally {
      if (descriptor) Object.defineProperty(crypto, 'randomUUID', descriptor)
      else Reflect.deleteProperty(crypto, 'randomUUID')
    }
  })

  it('passes every query field and scalar variant without dropping or coercing values', () => {
    const init = jest.fn()
    close = connect(init, jest.fn())
    const initialQuery: Required<XpertViewQuery> = {
      page: 2,
      pageSize: 25,
      cursor: 'opaque:cursor',
      search: ' 查询 text ',
      sortBy: 'createdAt',
      sortDirection: 'desc',
      filters: [
        { key: 'status', operator: 'in', value: ['open', 'closed'] },
        { key: 'score', operator: 'gte', value: 0 },
        { key: 'active', value: false },
        { key: 'owner', operator: 'eq', value: null }
      ],
      selectionId: 'record-42',
      parameters: { text: '', count: 0, active: false, empty: null, mixed: ['value', 2, true, null], list: [] }
    }
    message('init', { scopeRevision: 1, locale: 'zh-Hans', initialQuery })
    expect(init).toHaveBeenLastCalledWith({ locale: 'zh-Hans', initialQuery }, true)
  })

  it('updates language and theme without replaying the initial query over user edits', async () => {
    let query: XpertViewQuery = {}
    const init = jest.fn((context: RemoteComponentInit) => {
      if (context.initialQuery) query = context.initialQuery
    })
    const reset = jest.fn()
    close = connect(init, reset)
    const initialQuery: XpertViewQuery = { page: 1, search: 'initial', selectionId: 'record-1' }
    message('init', { scopeRevision: 1, initialQuery })
    const editedQuery: XpertViewQuery = {
      page: 3,
      search: 'user search',
      selectionId: 'record-2',
      filters: [{ key: 'status', operator: 'eq', value: 'open' }],
      parameters: { archived: false }
    }
    query = editedQuery
    message('init', { scopeRevision: 1, locale: 'zh-Hans', initialQuery })
    expect(init).toHaveBeenLastCalledWith({ locale: 'zh-Hans', theme: undefined }, false)
    const theme = { mode: 'dark', density: 'compact', tokens: { fontSize: 14 } }
    message('init', { scopeRevision: 1, locale: 'zh-Hans', theme, initialQuery })
    expect(init).toHaveBeenLastCalledWith({ locale: 'zh-Hans', theme }, false)
    expect(query).toBe(editedQuery)
    expect(reset).not.toHaveBeenCalled()
    const pending = request('requestData', { query })
    const calls = jest.mocked(window.parent.postMessage).mock.calls
    const outgoing = calls[calls.length - 1][0]
    expect(outgoing.query).toEqual(editedQuery)
    message('data', { requestId: outgoing.requestId, scopeRevision: 1, data: [] })
    await expect(pending).resolves.toEqual([])
  })

  it('initializes each new view context once, including a revision announced by a host event', () => {
    const init = jest.fn(),
      reset = jest.fn()
    close = connect(init, reset)
    message('init', { scopeRevision: 1, initialQuery: { selectionId: 'first' } })
    message('init', { scopeRevision: 2, initialQuery: { search: 'second' } })
    expect(init).toHaveBeenLastCalledWith({ locale: 'en-US', initialQuery: { search: 'second' } }, true)
    message('hostEvent', {
      event: { type: 'view.context.changed', data: { revision: 3, runtimeScope: { projectId: 'another-project' } } }
    })
    expect(reset).toHaveBeenCalledTimes(1)
    message('init', { scopeRevision: 3, initialQuery: { page: 4 } })
    expect(init).toHaveBeenLastCalledWith({ locale: 'en-US', initialQuery: { page: 4 } }, true)
    message('init', { scopeRevision: 3, locale: 'zh-Hans', initialQuery: { page: 4 } })
    expect(init).toHaveBeenLastCalledWith({ locale: 'zh-Hans' }, false)
    const count = init.mock.calls.length
    message('init', { scopeRevision: 2, initialQuery: { search: 'stale' } })
    expect(init).toHaveBeenCalledTimes(count)
    message('init', { instanceId: 'new-view', scopeRevision: 3, initialQuery: {} })
    expect(init).toHaveBeenLastCalledWith({ locale: 'en-US', initialQuery: {} }, true)
  })

  it('passes host View metadata without replaying query defaults on appearance updates', () => {
    const init = jest.fn()
    close = connect(init, jest.fn())
    const metadata = { manifest: { key: 'plugin__workbench' }, debug: { enabled: false, production: true } }
    const initialQuery = { selectionId: 'skill-a', page: 2, parameters: { screen: 'skill' } }
    message('init', { scopeRevision: 1, ...metadata, initialQuery })
    expect(init).toHaveBeenLastCalledWith(
      { locale: 'en-US', viewKey: 'plugin__workbench', debug: metadata.debug, initialQuery },
      true
    )

    message('init', { scopeRevision: 1, ...metadata, initialQuery, locale: 'zh-Hans', theme: { mode: 'dark' } })
    expect(init).toHaveBeenLastCalledWith(
      { locale: 'zh-Hans', theme: { mode: 'dark' }, viewKey: 'plugin__workbench', debug: metadata.debug },
      false
    )
  })

  it.each([
    null,
    [],
    { page: '2' },
    { page: 0 },
    { page: 1.5 },
    { pageSize: -1 },
    { cursor: 7 },
    { search: false },
    { sortBy: [] },
    { sortDirection: 'up' },
    { filters: {} },
    { filters: [{ key: 'status', operator: 'unsupported', value: 'open' }] },
    { filters: [{ key: 'status' }] },
    { filters: [{ key: 'score', value: Infinity }] },
    { filters: [{ key: 'owner', value: { id: 'user' } }] },
    { selectionId: 42 },
    { parameters: { nested: { value: true } } },
    { parameters: { invalid: [undefined] } },
    { parameters: { invalid: Number.NaN } },
    { unexpected: true }
  ])('rejects malformed initial query %j instead of partially accepting it', (initialQuery) => {
    const init = jest.fn()
    close = connect(init, jest.fn())
    message('init', { scopeRevision: 1, initialQuery })
    expect(init).not.toHaveBeenCalled()
  })

  it('invalidates pending and pinned requests on scope changes and releases them on close', async () => {
    const reset = jest.fn()
    close = connect(jest.fn(), reset)
    message('init', { scopeRevision: 1 })
    const pinned = scopedRequest()
    const beforeChange = request('requestData')
    message('hostEvent', {
      event: { type: 'view.context.changed', data: { revision: 2, runtimeScope: { projectId: 'new' } } }
    })
    await expect(beforeChange).rejects.toThrow('View context changed')
    await expect(pinned('executeFileAction')).rejects.toThrow('View context changed')
    expect(reset).toHaveBeenCalledTimes(1)
    const stillCurrent = scopedRequest()
    message('init', { scopeRevision: 1 })
    const beforeClose = stillCurrent('requestData')
    close()
    await expect(beforeClose).rejects.toThrow('View closed')
    await expect(request('requestData')).rejects.toThrow('not connected')
    expect(jest.getTimerCount()).toBe(0)
  })

  it('automatically reinitializes a retained View after context changes and resumes scoped reads', async () => {
    let revision = 1
    let rendered: string | null = null
    const host = jest.mocked(window.parent.postMessage)
    host.mockImplementation((data: { type: string }) => {
      if (data.type === 'ready') {
        const readyRevision = revision
        void Promise.resolve().then(() =>
          message('init', { scopeRevision: readyRevision, initialQuery: { selectionId: `skill-${readyRevision}` } })
        )
      }
    })
    const init = jest.fn((context: RemoteComponentInit, changed: boolean) => {
      if (changed) rendered = context.initialQuery?.selectionId ?? null
    })
    close = connect(init, () => {
      rendered = null
    })
    await Promise.resolve()
    expect(rendered).toBe('skill-1')
    const oldRead = request('requestData')
    const oldReadRejected = expect(oldRead).rejects.toThrow('View context changed')
    const pinned = scopedRequest()
    const changeContext = (nextRevision: number) =>
      message('hostEvent', {
        event: {
          type: 'view.context.changed',
          data: { revision: nextRevision, runtimeScope: { projectId: 'project' } }
        }
      })

    for (revision of [2, 3]) {
      changeContext(revision)
      expect(rendered).toBeNull()
      await Promise.resolve()
      expect(rendered).toBe(`skill-${revision}`)
      expect(init).toHaveBeenLastCalledWith(
        expect.objectContaining({ initialQuery: { selectionId: `skill-${revision}` } }),
        true
      )
      const read = request('requestData')
      const { requestId, scopeRevision } = host.mock.calls[host.mock.calls.length - 1][0]
      expect(scopeRevision).toBe(revision)
      message('data', { requestId, scopeRevision: revision - 1, data: 'stale' })
      message('data', { requestId, scopeRevision: revision, data: 'current' })
      await expect(read).resolves.toBe('current')

      const calls = host.mock.calls.length
      changeContext(revision)
      changeContext(revision - 1)
      expect(host).toHaveBeenCalledTimes(calls)
    }

    await oldReadRejected
    await expect(pinned('executeAction')).rejects.toThrow('View context changed')
    close()
    const calls = host.mock.calls.length
    changeContext(4)
    expect(host).toHaveBeenCalledTimes(calls)
    expect(jest.getTimerCount()).toBe(0)
  })
})
