import { HttpErrorResponse } from '@angular/common/http'

type RemoteComponentError = {
  message: string
  status?: number
  code?: string
  reason?: string
}

// Keep machine identifiers short and distinct from free-form diagnostics.
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const fallbackMessage = 'Request failed'

function errorMessage(body: object, fallback: string): string {
  if ('message' in body && typeof body.message === 'string' && body.message.trim()) return body.message
  if ('error' in body && body.error instanceof Error && typeof body.error.message === 'string')
    return body.error.message
  return fallback
}

/** Only explicit fields may cross the iframe boundary. Never stringify a thrown object. */
export function remoteComponentError(error: unknown): RemoteComponentError {
  const http = error instanceof HttpErrorResponse ? error : undefined
  const body: unknown = http ? http.error : error
  if (typeof body === 'string') return { message: body }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { message: http?.message ?? fallbackMessage }
  }
  if (http?.status === 0) return { message: errorMessage(body, http.message) }

  const result: RemoteComponentError = { message: errorMessage(body, fallbackMessage) }
  const status = http?.status ?? ('status' in body ? body.status : 'statusCode' in body ? body.statusCode : undefined)
  if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 600) result.status = status
  if ('code' in body && typeof body.code === 'string' && identifier.test(body.code)) result.code = body.code
  if ('reason' in body && typeof body.reason === 'string' && identifier.test(body.reason)) result.reason = body.reason
  return result
}
