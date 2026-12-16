import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import type { XpertExtensionViewManifest } from '@xpert-ai/contracts'
import { of, throwError } from 'rxjs'
import { RemoteComponentRendererComponent } from './remote-component-renderer.component'
import { flushRemoteEntry } from './remote-component-test-utils'

export function registerRemoteErrorTests(
  dependencies: () => {
    api: { getViewData: jest.Mock; executeAction: jest.Mock; executeFileAction: jest.Mock }
    manifest: XpertExtensionViewManifest
  }
) {
  async function request(data: object) {
    const fixture = TestBed.createComponent(RemoteComponentRendererComponent)
    fixture.componentRef.setInput('hostType', 'agent')
    fixture.componentRef.setInput('hostId', 'assistant-1')
    fixture.componentRef.setInput('manifest', {
      ...dependencies().manifest,
      actions: [
        { key: 'save', label: { en_US: 'Save' }, actionType: 'invoke' },
        { key: 'upload', label: { en_US: 'Upload' }, actionType: 'invoke', transport: 'file' }
      ]
    })
    await flushRemoteEntry(fixture)
    const frame: HTMLIFrameElement = fixture.nativeElement.querySelector('iframe')
    const post = jest.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => undefined)
    const envelope = {
      channel: 'xpertai.remote_component',
      protocolVersion: 1,
      instanceId: fixture.componentInstance.instanceId(),
      requestId: 'request-1'
    }
    window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { ...envelope, ...data } }))
    await flushRemoteEntry(fixture)
    expect(post).toHaveBeenCalledTimes(1)
    return { envelope, response: post.mock.calls[0][0] }
  }

  it.each([
    { status: 409, method: 'executeAction', data: { type: 'executeAction', actionKey: 'save' } },
    { status: 403, method: 'getViewData', data: { type: 'requestData' } },
    {
      status: 503,
      method: 'executeFileAction',
      data: { type: 'executeFileAction', actionKey: 'upload', file: { buffer: new ArrayBuffer(0) } }
    }
  ] as const)('forwards only the allowed error fields for $method (HTTP $status)', async ({ status, method, data }) => {
    const fields = { message: 'The operation is unavailable.', code: 'UNAVAILABLE', reason: 'view.busy' }
    const error = {
      ...fields,
      status: 500,
      requestId: 'other-request',
      type: 'data',
      stack: 'private',
      headers: { authorization: 'private' },
      cookie: 'private',
      token: 'private',
      sql: 'private',
      body: 'private',
      details: { nestedSecret: 'private' }
    }
    dependencies().api[method].mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status, error })))
    const { envelope, response } = await request(data)
    expect(response).toStrictEqual({ ...envelope, type: 'error', ...fields, status })
  })

  it('keeps a structured rejection even when there is no HTTP wrapper', async () => {
    const fields = { message: 'Refresh before saving.', code: 'CONFLICT', reason: 'stale_revision' }
    dependencies().api.executeAction.mockReturnValueOnce(throwError(() => ({ ...fields, token: 'private' })))
    const { envelope, response } = await request({ type: 'executeAction', actionKey: 'save' })
    expect(response).toStrictEqual({ ...envelope, type: 'error', ...fields })
  })

  it('keeps a resolved business failure on the action result channel', async () => {
    const result = {
      success: false,
      failure: { kind: 'business', code: 'INVALID_INPUT' },
      message: { en_US: 'Review your input.' },
      data: { reason: 'value_required' }
    }
    dependencies().api.executeAction.mockReturnValueOnce(of(result))
    const { envelope, response } = await request({ type: 'executeAction', actionKey: 'save' })
    expect(response).toStrictEqual({ ...envelope, type: 'actionResult', scopeRevision: expect.any(Number), result })
  })
}
