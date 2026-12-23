import { of, throwError } from 'rxjs'
import { createWorkbenchHostAction } from './workbench-host-action'

describe('trusted Workbench host effects', () => {
  const input = { sample: 42 }
  const secret = 'synthetic-only'
  const clipboard = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard')
  afterEach(() => {
    jest.restoreAllMocks()
    if (clipboard) Object.defineProperty(window.navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(window.navigator, 'clipboard')
  })
  function setup() {
    const writeText = jest.fn()
    const open = jest.spyOn(window, 'open').mockReturnValue(null)
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const executeAction = jest.fn()
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } })
    const handle = createWorkbenchHostAction({ executeAction }, document)
    const call = (payload: object = { input }, active = () => true) =>
      handle('current', 'view', { projectId: 'project' }, payload, active)
    const respond = (data: object) => executeAction.mockReturnValue(of({ success: true, data }))
    return { call, writeText, open, click, executeAction, respond }
  }
  it('uses only the current view and keeps protected results inside the active browser', async () => {
    const { call, executeAction, writeText, respond } = setup()
    expect(await call({ clipboard: 'local' })).toEqual({ saved: true })
    expect(executeAction).not.toHaveBeenCalled()
    respond({ effect: 'clipboard', text: secret })
    expect(await call()).toEqual({ saved: true })
    expect(executeAction).toHaveBeenCalledWith(
      'agent',
      'current',
      'view',
      'hostAction',
      { input },
      { projectId: 'project' }
    )
    expect(writeText).toHaveBeenLastCalledWith(secret)
    expect(await call({ input }, jest.fn().mockReturnValueOnce(true).mockReturnValue(false))).toMatchObject({
      code: 'stale_context'
    })
    expect(writeText).toHaveBeenCalledTimes(2)
    respond({ effect: 'result', value: { ok: true } })
    expect(await call()).toEqual({ ok: true })
  })
  it('accepts only safe document names and trusted destinations from the server', async () => {
    const { call, open, click, respond, executeAction } = setup()
    expect(await call({ effect: 'open', url: 'https://foreign.test' })).toMatchObject({ success: false })
    expect(executeAction).not.toHaveBeenCalled()
    for (const url of ['//foreign.test', 'javascript:alert(1)', 'https://docs.xpertai.cn.evil.test']) {
      respond({ effect: 'open', url })
      expect(await call()).toMatchObject({ success: false })
    }
    expect(open).not.toHaveBeenCalled()
    respond({ effect: 'open', url: '/local' })
    await call()
    expect(open).toHaveBeenCalledWith(window.location.origin + '/local', '_blank', 'noopener,noreferrer')
    respond({ effect: 'download', filename: '../outside.yaml', content: secret })
    expect(await call()).toMatchObject({ success: false })
    expect(click).not.toHaveBeenCalled()
  })
  it('maps safe errors, never relays raw server responses', async () => {
    const { call, executeAction, respond } = setup()
    executeAction.mockReturnValue(of({ success: false, failure: { code: 'conflict' }, data: secret }))
    expect(await call()).toEqual({ success: false, code: 'conflict' })
    respond({ token: secret })
    expect(await call()).toEqual({ success: false, code: 'failed' })
    executeAction.mockReturnValue(throwError(() => ({ body: secret })))
    expect(await call()).toEqual({ success: false, code: 'failed' })
  })
})
