import { HttpClient } from '@angular/common/http'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { of, Subject, throwError } from 'rxjs'
import { injectMcpAccess } from './mcp-access.runtime'

const widgetId = 'd41b8d9b-a083-44b7-966f-47c68a5740cd'
const nonce = '29708edb-6839-4d7f-b736-27d43c67b9e2'
const login = 'mcp.access.login'

function setup() {
  const session = signal('A')
  const post = jest.fn().mockReturnValue(of({ url: 'https://login.test/authorize' }))
  const refresh = jest.fn()
  const connect = jest.fn().mockResolvedValue({ status: 'connected' })
  const popup = { location: { replace: jest.fn() }, close: jest.fn(), opener: window, closed: false }
  const open = jest.spyOn(window, 'open').mockReturnValue(Object.assign(Object.create(null), popup))
  TestBed.configureTestingModule({ providers: [{ provide: HttpClient, useValue: { post } }] })
  const controller = TestBed.runInInjectionContext(() =>
    injectMcpAccess(signal('assistant'), session, connect, refresh)
  )
  TestBed.flushEffects()
  controller.threadChanged('thread')
  const click = (fields = {}, type = login) =>
    Reflect.apply(controller.onAction, undefined, [
      type,
      { widgetId, nonce, launchType: 'oauth', url: 'https://spoof.test', bindingId: 'spoof', ...fields }
    ])
  return { controller, click, session, post, open, popup, connect, refresh }
}
afterEach(() => jest.restoreAllMocks())

describe('MCP browser gestures', () => {
  it('uses only the signed-in launch and checks again once on focus', async () => {
    const { click, popup, post, refresh } = setup()
    await click()
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/assistant/cards/' + widgetId + '/' + nonce + '/launch'),
      {}
    )
    expect(popup.location.replace).toHaveBeenCalledWith('https://login.test/authorize')
    expect(post).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    await Promise.resolve()
    expect(post).toHaveBeenLastCalledWith(expect.stringMatching(/\/return$/), {})
    expect(post).toHaveBeenCalledTimes(2)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith('thread')
  })
  it('keeps server buttons, missing identifiers and invalid payloads out of the host', async () => {
    const { click, open, post } = setup()
    await click({}, 'mcp.access.save')
    await click({ nonce: '../' })
    await click({ widgetId: null })
    await click({ launchType: 'unknown' })
    expect(open).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })
  it('connects only the server-selected binding and sends no browser verdict', async () => {
    const { controller, post, open, connect, refresh } = setup()
    post.mockReturnValueOnce(of({ bindingId: 'trusted' }))
    await Reflect.apply(controller.onAction, undefined, [
      { type: login, payload: { widgetId, nonce, launchType: 'connector' } }
    ])
    expect(open).not.toHaveBeenCalled()
    expect(connect).toHaveBeenCalledWith({ assistantId: 'assistant', bindingId: 'trusted' })
    expect(post).toHaveBeenLastCalledWith(expect.stringMatching(/\/return$/), {})
    expect(refresh).toHaveBeenCalled()
  })
  it('leaves a cancelled connector available for a manual retry', async () => {
    const { post, click, connect } = setup()
    post.mockReturnValueOnce(of({ bindingId: 'trusted' }))
    connect.mockResolvedValueOnce({ status: 'cancelled' })
    await click({ launchType: 'connector' })
    expect(post).toHaveBeenCalledTimes(1)
  })
  it('aborts a pending launch when switching threads', async () => {
    const { controller, post, click, popup } = setup()
    post.mockReturnValueOnce(new Subject())
    const pending = click()
    controller.threadChanged('other')
    await pending
    expect(popup.location.replace).not.toHaveBeenCalled()
    expect(popup.close).toHaveBeenCalled()
  })
  it('does not return consent to a different session', async () => {
    const { session, post, click } = setup()
    await click()
    session.set('B')
    TestBed.flushEffects()
    window.dispatchEvent(new Event('focus'))
    expect(post).toHaveBeenCalledTimes(1)
  })
  it.each(['javascript:alert(1)', 'https://secret@unsafe.test'])('refuses unsafe redirects %s', async (url) => {
    const { post, click, popup } = setup()
    post.mockReturnValueOnce(of({ url }))
    await click()
    expect(popup.location.replace).not.toHaveBeenCalled()
    expect(popup.close).toHaveBeenCalled()
  })
  it('reloads on stale launch without using the redirect in the widget', async () => {
    const { post, click, popup, refresh } = setup()
    post.mockReturnValueOnce(throwError(() => new Error('expired')))
    await click()
    expect(popup.location.replace).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalled()
  })
})
