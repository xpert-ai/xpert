import { HttpErrorResponse } from '@angular/common/http'
import { remoteComponentError } from './remote-component-error'

describe('remoteComponentError', () => {
  it('keeps plain text, ordinary errors, empty responses and network failures message-only', () => {
    expect(remoteComponentError('Unavailable')).toStrictEqual({ message: 'Unavailable' })
    expect(remoteComponentError(new Error('Denied'))).toStrictEqual({ message: 'Denied' })
    expect(remoteComponentError(new HttpErrorResponse({ status: 503, error: 'Offline' }))).toStrictEqual({
      message: 'Offline'
    })
    const empty = new HttpErrorResponse({ status: 403, error: null })
    const network = new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') })
    for (const error of [empty, network]) {
      expect(remoteComponentError(error)).toStrictEqual({ message: error.message })
    }
    const offline = new HttpErrorResponse({ status: 0, error: { message: 'Offline', code: 'NETWORK' } })
    expect(remoteComponentError(offline)).toStrictEqual({ message: 'Offline' })
    expect(remoteComponentError({ error: new Error('Denied') })).toStrictEqual({ message: 'Denied' })
  })

  it('never serializes a thrown object or non-string message as a fallback', () => {
    const diagnostics = { token: 'private', stack: 'private' }
    expect(remoteComponentError(diagnostics)).toStrictEqual({ message: 'Request failed' })
    const error = { code: 'DENIED', message: [diagnostics], details: diagnostics }
    expect(remoteComponentError(new HttpErrorResponse({ status: 403, error }))).toStrictEqual({
      message: 'Request failed',
      status: 403,
      code: 'DENIED'
    })
  })

  it('accepts only short identifiers and integer error statuses, independently', () => {
    const message = 'Try again.'
    const code = 'A'.repeat(64)
    expect(remoteComponentError({ message, statusCode: 400, code, reason: 'locked-by_user.1' })).toStrictEqual({
      message,
      status: 400,
      code,
      reason: 'locked-by_user.1'
    })
    expect(remoteComponentError({ message, status: 599, code, reason: 'not an identifier' })).toStrictEqual({
      message,
      status: 599,
      code
    })
    for (const invalid of ['', ' ', 'x'.repeat(65), 'line\nbreak', 'a/b', { nestedSecret: 'private' }, 123]) {
      expect(remoteComponentError({ message, code: invalid, reason: invalid })).toStrictEqual({ message })
    }
    for (const status of [0, 399, 409.1, 600, '403']) {
      expect(remoteComponentError({ message, status })).toStrictEqual({ message })
    }
  })
})
