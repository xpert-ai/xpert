jest.mock('@cloud/app/@core/state', () => ({
  Store: class Store {}
}))

jest.mock('../@core', () => ({
  XpertAPIService: class XpertAPIService {}
}))

import { TestBed } from '@angular/core/testing'
import { HttpErrorResponse } from '@angular/common/http'
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router'
import { of, throwError } from 'rxjs'
import { XpertAPIService } from '../@core'
import { authGuard, redirectLegacyPublicChatkitRoute, routes } from './routes'

describe('public xpert routes', () => {
  afterEach(() => {
    TestBed.resetTestingModule()
  })

  function bootstrap(result: ReturnType<typeof of> | ReturnType<typeof throwError>) {
    const getChatApp = jest.fn(() => result)
    const login = {} as UrlTree
    const createUrlTree = jest.fn(() => login)
    TestBed.configureTestingModule({
      providers: [
        { provide: XpertAPIService, useValue: { getChatApp } },
        { provide: Router, useValue: { createUrlTree } }
      ]
    })
    const route = new ActivatedRouteSnapshot()
    route.params = { name: 'sales' }
    route.data = { title: 'ChatKit Xpert' }
    const state = { url: '/x-chatkit/x/sales/c/private-thread' } as RouterStateSnapshot
    return {
      route,
      state,
      getChatApp,
      createUrlTree,
      login,
      run: () => TestBed.runInInjectionContext(() => authGuard(route, state))
    }
  }

  it('opens public metadata without redirecting to login', async () => {
    const xpert = { id: 'published', app: { enabled: true, public: true } }
    const f = bootstrap(of(xpert))
    expect(await f.run()).toBe(true)
    expect(f.route.data).toEqual({ title: 'ChatKit Xpert', xpert, chatAppErrorStatus: null })
    expect(f.createUrlTree).not.toHaveBeenCalled()
  })

  it('requires the server to resolve the requested public project', async () => {
    const xpert = { id: 'published', app: { public: true }, publicProject: { id: 'p', name: 'Sample' } }
    const f = bootstrap(of(xpert))
    f.route.params = { name: 'sales', projectId: 'p' }
    expect(await f.run()).toBe(true)
    expect(f.getChatApp).toHaveBeenCalledWith('sales', 'p')
    expect(f.route.data.xpert).toEqual(xpert)
  })

  it.each([undefined, { id: 'other' }])('rejects stale metadata for a project link (%j)', async (publicProject) => {
    const f = bootstrap(of({ id: 'published', app: { public: true }, publicProject }))
    f.route.params = { name: 'sales', projectId: 'p' }
    expect(await f.run()).toBe(true)
    expect(f.route.data).toMatchObject({ xpert: null, chatAppErrorStatus: 403 })
    expect(f.createUrlTree).not.toHaveBeenCalled()
  })

  it('stays on a denied public project instead of switching to a private session', async () => {
    const f = bootstrap(throwError(() => new HttpErrorResponse({ status: 401 })))
    f.route.params = { name: 'sales', projectId: 'p' }
    expect(await f.run()).toBe(true)
    expect(f.route.data.xpert).toBeNull()
    expect(f.createUrlTree).not.toHaveBeenCalled()
  })

  it('preserves the return URL only when authentication is required', async () => {
    const f = bootstrap(throwError(() => new HttpErrorResponse({ status: 401 })))
    expect(await f.run()).toBe(f.login)
    expect(f.createUrlTree).toHaveBeenCalledWith(['/auth/login'], { queryParams: { returnUrl: f.state.url } })
  })

  it.each([0, 403, 404, 500, 503])(
    'renders a %s failure in the chat shell without redirecting or keeping stale metadata',
    async (status) => {
      const f = bootstrap(throwError(() => new HttpErrorResponse({ status })))
      f.route.data = { xpert: { id: 'previous' } }
      expect(await f.run()).toBe(true)
      expect(f.route.data).toEqual({ xpert: null, chatAppErrorStatus: status })
      expect(f.createUrlTree).not.toHaveBeenCalled()
    }
  )

  it('treats an empty metadata response as unavailable', async () => {
    const f = bootstrap(of(null))
    expect(await f.run()).toBe(true)
    expect(f.route.data.chatAppErrorStatus).toBe(404)
    expect(f.createUrlTree).not.toHaveBeenCalled()
  })

  it('redirects /x/:name to the ChatKit public entry', () => {
    const route = routes.find((item) => item.path === ':name')

    expect(route?.component).toBeUndefined()
    expect(route?.redirectTo).toEqual(expect.any(Function))
  })

  it('redirects /x/:name/c/:id to the ChatKit public conversation entry', () => {
    const route = routes.find((item) => item.path === ':name/c/:id')

    expect(route?.component).toBeUndefined()
    expect(route?.redirectTo).toEqual(expect.any(Function))
  })

  it('preserves query params and fragment when redirecting old conversation URLs', () => {
    const urlTree = {} as UrlTree
    const createUrlTree = jest.fn(() => urlTree)

    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: {
            createUrlTree
          }
        }
      ]
    })

    const result = TestBed.runInInjectionContext(() =>
      redirectLegacyPublicChatkitRoute({
        params: {
          name: 'sales',
          id: 'thread-1'
        },
        queryParams: {
          source: 'qr'
        },
        fragment: 'top'
      } as Parameters<typeof redirectLegacyPublicChatkitRoute>[0])
    )

    expect(result).toBe(urlTree)
    expect(createUrlTree).toHaveBeenCalledWith(['/x-chatkit', 'x', 'sales', 'c', 'thread-1'], {
      queryParams: {
        source: 'qr'
      },
      fragment: 'top'
    })
  })
})
