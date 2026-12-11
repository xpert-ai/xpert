import { HttpContext, HttpErrorResponse, HttpRequest } from '@angular/common/http'
import { firstValueFrom, throwError } from 'rxjs'
import { AuthStrategy } from '../auth'
import { SKIP_AUTH_REFRESH } from '../auth/http-context'
import { TokenInterceptor } from '../interceptors/token.interceptor'
import { Store } from './store.service'
import { XpertAPIService } from './xpert.service'

describe('public app bootstrap authentication', () => {
  it('passes a private-app 401 to the route guard without refreshing or logging out', async () => {
    const auth = { refreshToken: jest.fn(), logout: jest.fn() }
    const interceptor = new TokenInterceptor({ token: 'stale-token' } as Store, auth as unknown as AuthStrategy)
    const unauthorized = new HttpErrorResponse({ status: 401 })
    const next = { handle: jest.fn(() => throwError(() => unauthorized)) }
    const get = jest.fn((_url: string, options: { context: HttpContext; withCredentials: boolean }) => {
      const request = new HttpRequest('GET', _url, options)
      expect(request.context.get(SKIP_AUTH_REFRESH)).toBe(true)
      expect(request.withCredentials).toBe(true)
      return interceptor.intercept(request, next)
    })
    const service = { apiBaseUrl: '/api/xpert', httpClient: { get } }
    const response = XpertAPIService.prototype.getChatApp.call(service, 'studio')
    await expect(firstValueFrom(response)).rejects.toBe(unauthorized)
    expect(auth.refreshToken).not.toHaveBeenCalled()
    expect(auth.logout).not.toHaveBeenCalled()
    expect(next.handle).toHaveBeenCalledTimes(1)
  })
})
