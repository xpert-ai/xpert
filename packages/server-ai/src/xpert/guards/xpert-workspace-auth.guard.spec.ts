import { ApiKeyBindingType, IApiPrincipal, SecretTokenBindingType } from '@xpert-ai/contracts'
import { ExecutionContext, ForbiddenException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { AssertUserXpertGrantQuery } from '@xpert-ai/server-core'
import { Reflector } from '@nestjs/core'
import { XpertWorkspaceAuthGuard } from './xpert-workspace-auth.guard'

describe('XpertWorkspaceAuthGuard', () => {
    class TestGuard extends XpertWorkspaceAuthGuard {
        protected override authenticateClientSecret() {
            return true
        }
    }

    let queries: QueryBus
    let assertGrant: jest.SpyInstance
    beforeEach(() => {
        queries = Object.create(QueryBus.prototype)
        assertGrant = jest.spyOn(queries, 'execute').mockResolvedValue(undefined)
    })
    afterEach(() => jest.restoreAllMocks())

    function context(principal: IApiPrincipal, xpertId = 'xpert-1'): ExecutionContext {
        const request = {
            headers: { authorization: 'Bearer cs-x-test' },
            params: { id: xpertId },
            user: principal
        }

        return {
            getClass: () => class TestController {},
            getHandler: () => () => undefined,
            switchToHttp: () => ({
                getRequest: () => request,
                getResponse: () => ({ headersSent: false, setHeader: jest.fn() })
            })
        } as unknown as ExecutionContext
    }

    function userXpertPrincipal(entityId: string): IApiPrincipal {
        return {
            id: 'user-1',
            tenantId: 'tenant-1',
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant', xpertId: entityId },
            apiKey: {
                type: ApiKeyBindingType.ASSISTANT,
                tenantId: 'tenant-1',
                entityId
            }
        } as IApiPrincipal
    }

    it('accepts a delegated user session bound to the requested assistant', async () => {
        const guard = new TestGuard(new Reflector(), queries)

        await expect(guard.canActivate(context(userXpertPrincipal('xpert-1')))).resolves.toBe(true)
        expect(assertGrant).toHaveBeenCalledWith(expect.any(AssertUserXpertGrantQuery))
    })

    it('rejects a revoked delegated grant even for the bound assistant', async () => {
        const guard = new TestGuard(new Reflector(), queries)
        assertGrant.mockRejectedValue(new ForbiddenException('Grant revoked'))

        await expect(guard.canActivate(context(userXpertPrincipal('xpert-1')))).rejects.toThrow('Grant revoked')
    })

    it('rejects a delegated user session bound to another assistant', async () => {
        const guard = new TestGuard(new Reflector(), queries)

        await expect(guard.canActivate(context(userXpertPrincipal('xpert-2')))).rejects.toBeInstanceOf(
            ForbiddenException
        )
    })

    it('also restricts API keys to their bound assistant', async () => {
        const guard = new TestGuard(new Reflector(), queries)
        const principal = { ...userXpertPrincipal('xpert-2'), principalType: 'api_key' } as IApiPrincipal
        await expect(guard.canActivate(context(principal))).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('rejects a delegated session without an assistant API binding', async () => {
        const guard = new TestGuard(new Reflector(), queries)
        const principal = {
            ...userXpertPrincipal('xpert-1'),
            resourceScope: { kind: 'workspace', workspaceId: 'xpert-1' },
            apiKey: {
                type: ApiKeyBindingType.WORKSPACE,
                entityId: 'xpert-1'
            }
        } as IApiPrincipal

        await expect(guard.canActivate(context(principal))).rejects.toBeInstanceOf(ForbiddenException)
    })

    it.each([SecretTokenBindingType.PUBLIC_XPERT, SecretTokenBindingType.ENTERPRISE_XPERT])(
        'rejects non-interactive client secret binding %s',
        async (bindingType) => {
            const guard = new TestGuard(new Reflector(), queries)
            const principal = {
                ...userXpertPrincipal('xpert-1'),
                clientSecretBindingType: bindingType
            } as IApiPrincipal

            await expect(guard.canActivate(context(principal))).rejects.toBeInstanceOf(ForbiddenException)
        }
    )
})
