import { ForbiddenException } from '@nestjs/common'
import { type IApiPrincipal, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveExecutionIdentityCommand, SocketRequestContextInterceptor } from '@xpert-ai/server-core'
import { CONVERSATION_TURN } from '../../chat-conversation/conversation-turn'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { defer, firstValueFrom } from 'rxjs'
import { CreationService } from './creation.service'
import { policy } from './policy'

afterEach(() => jest.restoreAllMocks())
it.each(['membership', 'expiry'])('stops a delegated operation on a change of %s during lookup', async (reason) => {
    const user: IApiPrincipal = {
        id: 'member',
        type: UserType.USER,
        tenantId: 'tenant',
        requestedUserId: 'member',
        requestedOrganizationId: 'org',
        principalType: 'client_secret',
        clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
        clientSecretId: 'session',
        clientSecretExpiresAt: new Date(Date.now() + 60000),
        grantSource: { kind: 'assistant' },
        resourceScope: { kind: 'assistant', xpertId: 'creator' }
    }
    const execute = jest.fn(async () => {
        if (reason === 'membership') throw new ForbiddenException('No longer a member')
        user.clientSecretExpiresAt = new Date(1)
        return undefined
    })
    const access = { getAccessiblePublishedXpertForCurrentUser: jest.fn(), assertCanAuthorById: jest.fn() }
    const service = new CreationService(
        null,
        { execute } as never,
        null,
        null,
        null,
        null,
        access as never,
        access as never
    )
    const scope = {
        tenantId: 'tenant',
        userId: 'member',
        organizationId: 'org',
        executionId: 'run',
        threadId: 'thread',
        conversationId: 'chat',
        xpertId: 'creator'
    }
    const operation = jest.fn()
    jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    const headers = { 'organization-id': 'org', 'x-scope-level': 'organization' }
    const turn = { ...scope, isStart: true, isPrimaryAgent: true }
    const call = { host: { ...scope, [CONVERSATION_TURN]: turn }, executionId: 'run', settings: policy.parse({}) }
    const env = new ExecutionContextHost([{ handshake: { user, headers } }])
    const result = firstValueFrom(
        new SocketRequestContextInterceptor().intercept(env, {
            handle: () => defer(() => service.asEditor(call, operation))
        })
    )
    await expect(result).rejects.toBeInstanceOf(ForbiddenException)
    expect(access.getAccessiblePublishedXpertForCurrentUser).toHaveBeenCalledWith('creator')
    expect(access.assertCanAuthorById).toHaveBeenCalledWith('creator')
    expect(execute).toHaveBeenCalledWith(
        new ResolveExecutionIdentityCommand({
            kind: 'user',
            userId: 'member',
            tenantId: 'tenant',
            organizationId: 'org'
        })
    )
    expect(operation).not.toHaveBeenCalled()
})
