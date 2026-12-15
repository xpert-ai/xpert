import { BadRequestException } from '@nestjs/common'
import { RolesEnum, IApiPrincipal, SecretTokenBindingType } from '@xpert-ai/contracts'
import { runWithRequestContext } from './request-context.middleware'
import { RequestContext } from './request-context'

const TENANT_SCOPE = 'tenant'
const ORGANIZATION_SCOPE = 'organization'

describe('RequestContext scope parsing', () => {
  function runInContext<T>(
    req: {
      headers?: Record<string, string>
      user?: { id?: string; tenantId?: string; role?: { name?: string } }
    },
    callback: () => T
  ): T {
    let result: T

    runWithRequestContext(req as any, {} as any, () => {
      result = callback()
    })

    return result
  }

  it('does not infer the origin from a user, arbitrary request properties or client-controlled headers', () => {
    const request = {
      user: { id: 'executor', tenantId: 'tenant' },
      initiator: { userId: 'untrusted' },
      headers: { 'x-initiator-id': 'forged' }
    }
    runWithRequestContext(request, {}, () => {
      expect(RequestContext.currentUserId()).toBe('executor')
      expect(RequestContext.currentInitiator()).toBeNull()
      expect(RequestContext.currentInitiatorId()).toBeNull()
    })
  })

  it('parses explicit tenant scope from headers', () => {
    const scope = runInContext(
      {
        headers: {
          'tenant-id': 'tenant-1',
          'x-scope-level': TENANT_SCOPE
        },
        user: {
          tenantId: 'tenant-1'
        }
      },
      () => RequestContext.getScope()
    )

    expect(scope).toEqual({
      tenantId: 'tenant-1',
      level: TENANT_SCOPE,
      organizationId: null
    })
  })

  it('falls back to organization scope when only Organization-Id is provided', () => {
    const scope = runInContext(
      {
        headers: {
          'tenant-id': 'tenant-1',
          'organization-id': 'org-1'
        },
        user: {
          tenantId: 'tenant-1'
        }
      },
      () => RequestContext.getScope()
    )

    expect(scope).toEqual({
      tenantId: 'tenant-1',
      level: ORGANIZATION_SCOPE,
      organizationId: 'org-1'
    })
  })

  it('rejects conflicting tenant scope headers', () => {
    expect(() =>
      runInContext(
        {
          headers: {
            'tenant-id': 'tenant-1',
            'organization-id': 'org-1',
            'x-scope-level': TENANT_SCOPE
          },
          user: {
            tenantId: 'tenant-1'
          }
        },
        () => RequestContext.getScope()
      )
    ).toThrow(BadRequestException)
  })

  it('requires Organization-Id for explicit organization scope', () => {
    expect(() =>
      runInContext(
        {
          headers: {
            'tenant-id': 'tenant-1',
            'x-scope-level': ORGANIZATION_SCOPE
          },
          user: {
            tenantId: 'tenant-1'
          }
        },
        () => RequestContext.requireOrganizationScope()
      )
    ).toThrow(BadRequestException)
  })

  it('falls back to the authenticated request user role when the bearer token is not a platform JWT', () => {
    const hasRole = runInContext(
      {
        headers: {
          authorization: 'Bearer oidc-token'
        },
        user: {
          tenantId: 'tenant-1',
          role: {
            name: RolesEnum.SUPER_ADMIN
          }
        }
      },
      () => RequestContext.hasRole(RolesEnum.SUPER_ADMIN)
    )

    expect(hasRole).toBe(true)
  })

  it('reads the same host-bound initiator across SDK copies without using the execution user', () => {
    const origin = Object.freeze({
      tenantId: 'tenant',
      userId: 'origin',
      organizationId: null,
      authenticationType: 'user'
    })
    runWithRequestContext({ user: { id: 'worker', tenantId: 'tenant' }, headers: {} }, {}, () => {
      Object.defineProperty(RequestContext.currentRequestContext(), 'initiator', { value: origin })
      jest.isolateModules(() => {
        const copy: typeof import('./request-context') = require('./request-context')
        expect(copy.RequestContext.currentInitiator()).toBe(origin)
        expect(copy.RequestContext.currentInitiatorId()).toBe('origin')
        expect(copy.RequestContext.currentUserId()).toBe('worker')
      })
    })
  })

  it('shares the async context store across separately evaluated SDK modules', () => {
    let first: typeof import('./request-context').als | undefined
    let second: typeof import('./request-context').als | undefined

    jest.isolateModules(() => {
      first = require('./request-context').als
    })
    jest.isolateModules(() => {
      second = require('./request-context').als
    })

    expect(first).toBeDefined()
    expect(second).toBe(first)
  })
})

describe('RequestContext conversation credentials', () => {
  afterEach(() => jest.restoreAllMocks())
  it('recognizes a scoped principal without inventing an API key', () => {
    const principal = {
      id: 'A',
      principalType: 'client_secret',
      clientSecretBindingType: SecretTokenBindingType.USER_CONVERSATION,
      resourceScope: { kind: 'conversation', conversationId: 'D' }
    } as IApiPrincipal
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
    expect(RequestContext.currentApiPrincipal()).toBe(principal)
    expect(RequestContext.currentApiKey()).toBeNull()
  })
})
