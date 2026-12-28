import { DOCUMENT } from '@angular/common'
import { HttpClient } from '@angular/common/http'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { environment } from '@cloud/environments/environment'
import { TranslateService } from '@ngx-translate/core'
import { createChatKit } from '@xpert-ai/chatkit-angular'
import { ZardDialogService } from '@xpert-ai/headless-ui'
import { BehaviorSubject, of } from 'rxjs'
import { AppService } from '../../app.service'
import { Store, ToastrService } from '../../@core'
import { injectHostedAssistantChatkitControl, resolveAuthSessionScope } from './assistant-chatkit.runtime'

jest.mock('../../app.service', () => ({
  AppService: class AppService {}
}))

jest.mock('../../@core/state/store.service', () => ({
  Store: class Store {}
}))

jest.mock('../../@core', () => ({
  AssistantBindingService: class AssistantBindingService {},
  AssistantBindingScope: { ORGANIZATION: 'organization' },
  AssistantBindingSourceScope: { NONE: 'none', ORGANIZATION: 'organization' },
  AssistantCode: { CHATBI: 'chatbi' },
  Store: jest.requireMock('../../@core/state/store.service').Store,
  ToastrService: class ToastrService {},
  getErrorMessage: jest.fn((error?: { message?: string }) => error?.message ?? ''),
  resolveAbsoluteApiBaseUrl: jest.fn((value?: string | null) => value?.trim() || window.location.origin)
}))

jest.mock('@xpert-ai/chatkit-angular', () => ({
  createChatKit: jest.fn()
}))

function createJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`
}

function flushAngularEffects() {
  const testBed = TestBed as unknown as {
    tick?: () => void
    flushEffects?: () => void
  }
  testBed.tick?.()
  testBed.flushEffects?.()
}

function setupHostedRuntime(initialToken: string, httpClient: { post: jest.Mock } | null = null) {
  const setOptions = jest.fn()
  const createChatKitMock = createChatKit as jest.Mock
  createChatKitMock.mockImplementation(() => ({ setOptions }))

  const token$ = new BehaviorSubject<string | null>(initialToken)
  const loading = signal(false)

  TestBed.configureTestingModule({
    providers: [
      { provide: DOCUMENT, useValue: document },
      { provide: HttpClient, useValue: httpClient },
      { provide: ZardDialogService, useValue: { open: jest.fn() } },
      {
        provide: TranslateService,
        useValue: {
          currentLang: 'en',
          instant: (_key: string, params?: { Default?: string }) => params?.Default ?? _key
        }
      },
      { provide: ToastrService, useValue: { error: jest.fn() } },
      { provide: AppService, useValue: { lang: signal('en'), theme$: signal({ primary: 'light' }) } },
      {
        provide: Store,
        useValue: {
          get token() {
            return token$.value
          },
          token$,
          user$: of({ id: 'user-1', tenantId: 'tenant-1' }),
          organizationId: 'org-1',
          hasPermission: jest.fn(() => false),
          selectOrganizationId: () => of('org-1')
        }
      }
    ]
  })

  const control = TestBed.runInInjectionContext(() =>
    injectHostedAssistantChatkitControl({
      identity: signal('assistant-1'),
      assistantId: signal('assistant-1'),
      loading,
      frameUrl: signal('/chatkit'),
      titleKey: 'XP.Xpert.Assistant',
      titleDefault: 'Assistant'
    })
  )
  flushAngularEffects()

  return { control, token$, loading, createChatKitMock, setOptions }
}

describe('hosted ChatKit session stability across token refresh', () => {
  const originalApiBaseUrl = environment.API_BASE_URL

  beforeEach(() => {
    jest.clearAllMocks()
    environment.API_BASE_URL = originalApiBaseUrl
  })

  afterEach(() => {
    TestBed.resetTestingModule()
  })

  it('derives stable JWT subject scopes and fails closed for opaque or malformed tokens', () => {
    const first = createJwt({ id: 'user-1', tenantId: 'tenant-1', username: '张伟', exp: 1000 })
    const refreshed = createJwt({ id: 'user-1', tenantId: 'tenant-1', username: '张伟', exp: 4600 })
    const otherUser = createJwt({ id: 'user-2', tenantId: 'tenant-1', exp: 4600 })
    const otherTenant = createJwt({ id: 'user-1', tenantId: 'tenant-2', exp: 4600 })
    const noSubject = createJwt({ tenantId: 'tenant-1', exp: 4600 })

    expect(resolveAuthSessionScope(first)).toBe(resolveAuthSessionScope(refreshed))
    expect(resolveAuthSessionScope(first)).not.toBe(resolveAuthSessionScope(otherUser))
    expect(resolveAuthSessionScope(first)).not.toBe(resolveAuthSessionScope(otherTenant))
    expect(resolveAuthSessionScope(noSubject)).toBe(`raw:${noSubject}`)
    expect(resolveAuthSessionScope('not.a.jwt')).toBe('raw:not.a.jwt')
    expect(resolveAuthSessionScope('   ')).toBe('')
    expect(resolveAuthSessionScope(null)).toBe('')
  })

  it('keeps the mounted ChatKit control and sessionKey when the same user JWT refreshes', async () => {
    const firstJwt = createJwt({ id: 'user-1', tenantId: 'tenant-1', username: '张伟', exp: 1000 })
    const refreshedJwt = createJwt({ id: 'user-1', tenantId: 'tenant-1', username: '张伟', exp: 4600 })
    const { control, token$, loading, createChatKitMock, setOptions } = setupHostedRuntime(firstJwt, null)

    const initialControl = control()
    const initialOptions = createChatKitMock.mock.calls[0][0]
    expect(createChatKitMock).toHaveBeenCalledTimes(1)

    token$.next(refreshedJwt)
    flushAngularEffects()

    expect(createChatKitMock).toHaveBeenCalledTimes(1)
    expect(setOptions).not.toHaveBeenCalled()
    expect(control()).toBe(initialControl)
    await expect(initialOptions.api.getClientSecret('expired')).resolves.toEqual({
      secret: refreshedJwt,
      organizationId: 'org-1'
    })

    // Refreshing while a host navigation is loading must also retain the mounted frame.
    loading.set(true)
    token$.next(createJwt({ id: 'user-1', tenantId: 'tenant-1', exp: 8200 }))
    flushAngularEffects()
    expect(control()).toBe(initialControl)
  })

  it('keeps HTTP-backed hosted ChatKit sessions mounted across same-user JWT refresh', async () => {
    const firstJwt = createJwt({ id: 'user-1', tenantId: 'tenant-1', exp: 1000 })
    const refreshedJwt = createJwt({ id: 'user-1', tenantId: 'tenant-1', exp: 4600 })
    const post = jest.fn(() => of({ client_secret: 'cs-x-renewed' }))
    const { control, token$, createChatKitMock, setOptions } = setupHostedRuntime(firstJwt, { post })

    const initialControl = control()
    const initialOptions = createChatKitMock.mock.calls[0][0]

    token$.next(refreshedJwt)
    flushAngularEffects()

    expect(createChatKitMock).toHaveBeenCalledTimes(1)
    expect(setOptions).not.toHaveBeenCalled()
    expect(control()).toBe(initialControl)
    await expect(initialOptions.api.getClientSecret('expired')).resolves.toEqual({
      secret: 'cs-x-renewed',
      organizationId: 'org-1'
    })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('rotates the ChatKit session when the JWT belongs to a different user or tenant', async () => {
    const user1Jwt = createJwt({ id: 'user-1', tenantId: 'tenant-1', exp: 1000 })
    const user2Jwt = createJwt({ id: 'user-2', tenantId: 'tenant-1', exp: 2000 })
    const tenant2Jwt = createJwt({ id: 'user-2', tenantId: 'tenant-2', exp: 3000 })
    const { control, token$, createChatKitMock } = setupHostedRuntime(user1Jwt, null)

    const firstControl = control()
    const firstOptions = createChatKitMock.mock.calls[0][0]

    token$.next(user2Jwt)
    flushAngularEffects()

    expect(createChatKitMock).toHaveBeenCalledTimes(2)
    expect(control()).not.toBe(firstControl)
    const secondOptions = createChatKitMock.mock.calls[1][0]
    expect(secondOptions.sessionKey).not.toBe(firstOptions.sessionKey)
    // A superseded session must never read the newly logged-in user's fallback token.
    await expect(firstOptions.api.getClientSecret('expired')).resolves.toEqual({
      secret: '',
      organizationId: 'org-1'
    })

    token$.next(tenant2Jwt)
    flushAngularEffects()

    expect(createChatKitMock).toHaveBeenCalledTimes(3)
    expect(createChatKitMock.mock.calls[2][0].sessionKey).not.toBe(secondOptions.sessionKey)
  })

  it('rotates on logout, re-login, and distinct non-JWT opaque tokens', () => {
    const userJwt = createJwt({ id: 'user-1', tenantId: 'tenant-1', exp: 1000 })
    const { control, token$, loading, createChatKitMock } = setupHostedRuntime(userJwt, null)

    const firstSessionKey = createChatKitMock.mock.calls[0][0].sessionKey

    loading.set(true)
    token$.next(null)
    flushAngularEffects()
    expect(control()).toBeNull()

    loading.set(false)
    token$.next(userJwt)
    flushAngularEffects()
    expect(createChatKitMock).toHaveBeenCalledTimes(2)
    const reloginSessionKey = createChatKitMock.mock.calls[1][0].sessionKey
    expect(reloginSessionKey).not.toBe(firstSessionKey)

    token$.next('opaque-token-1')
    flushAngularEffects()
    token$.next('opaque-token-2')
    flushAngularEffects()
    expect(createChatKitMock).toHaveBeenCalledTimes(4)
  })
})
