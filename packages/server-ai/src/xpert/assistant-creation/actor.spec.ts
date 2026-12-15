import {
    AIPermissionsEnum,
    SecretTokenBindingType,
    UserType,
    type IApiPrincipal,
    type TClientSecretGrantSource
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SocketRequestContextInterceptor } from '@xpert-ai/server-core'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { defer, firstValueFrom, of } from 'rxjs'
import { CONVERSATION_TURN } from '../../chat-conversation/conversation-turn'
import { authorizeCreation, installationKey, sourcePrefix } from './actor'

const origin = { creator: 'creator', thread: 'thread', userId: 'user', tenantId: 'tenant', organizationId: 'org' }
const scope = {
    tenantId: origin.tenantId,
    organizationId: origin.organizationId,
    userId: origin.userId,
    threadId: origin.thread,
    conversationId: 'chat',
    xpertId: origin.creator,
    executionId: 'run',
    inputMessageId: 'message'
}
const ctx = { ...scope, [CONVERSATION_TURN]: { ...scope, isPrimaryAgent: true, isStart: true } }
function authenticated(check: () => void, grantSource?: TClientSecretGrantSource) {
    const member = { id: origin.userId, tenantId: origin.tenantId, type: UserType.USER }
    const principal: IApiPrincipal = {
        ...member,
        principalType: 'client_secret',
        clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
        resourceScope: { kind: 'assistant', xpertId: origin.creator },
        grantSource,
        requestedOrganizationId: origin.organizationId,
        requestedUserId: member.id,
        clientSecretId: 'credential',
        clientSecretExpiresAt: new Date(Date.now() + 60000)
    }
    const env = new ExecutionContextHost([
        { handshake: { user: grantSource ? principal : member, headers: { 'organization-id': origin.organizationId } } }
    ])
    return firstValueFrom(
        new SocketRequestContextInterceptor().intercept(env, { handle: () => defer(() => of(check())) })
    )
}
beforeEach(() => {
    jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
})
afterEach(() => jest.restoreAllMocks())
it('requires a live authenticated direct request, regardless of the caller-provided identifiers', async () => {
    expect(() => authorizeCreation(ctx, 'run')).toThrow()
    await authenticated(() => expect(authorizeCreation(ctx, 'run')).toEqual(origin))
    await authenticated(() => expect(authorizeCreation(ctx, 'run')).toEqual(origin), { kind: 'assistant' })
    await authenticated(() => expect(() => authorizeCreation(ctx, 'run')).toThrow(), {
        kind: 'project',
        projectId: 'p'
    })
    await authenticated(() => expect(() => authorizeCreation(ctx, 'run')).toThrow(), {
        kind: 'conversation',
        conversationId: 'chat',
        requesterXpertId: 'caller'
    })
})
it('checks the primary agent, every scope field and both live permissions at use', () =>
    authenticated(() => {
        expect(authorizeCreation(ctx, 'run')).toEqual(origin)
        expect(() => authorizeCreation(ctx, 'other')).toThrow()
        for (const field of [...Object.keys(scope), 'projectId']) {
            expect(() => authorizeCreation({ ...ctx, [field]: 'other' }, 'run')).toThrow()
            const turn = { ...ctx[CONVERSATION_TURN], [field]: 'other' }
            expect(() => authorizeCreation({ ...ctx, [CONVERSATION_TURN]: turn }, 'run')).toThrow()
        }
        const project = { ...ctx, projectId: 'p', [CONVERSATION_TURN]: { ...ctx[CONVERSATION_TURN], projectId: 'p' } }
        expect(() => authorizeCreation(project, 'run')).toThrow()
        for (const change of [{ isPrimaryAgent: false }, { isStart: false }, { leaderKey: 'caller' }]) {
            const turn = { ...ctx[CONVERSATION_TURN], ...change }
            expect(() => authorizeCreation({ ...ctx, [CONVERSATION_TURN]: turn }, 'run')).toThrow()
        }
        for (const denied of [AIPermissionsEnum.XPERT_EDIT, AIPermissionsEnum.APPLICATION_INSTALL]) {
            jest.mocked(RequestContext.hasPermission).mockImplementation((permission) => permission !== denied)
            expect(() => authorizeCreation(ctx, 'run')).toThrow()
        }
    }))
it('retains the item key over retries but isolates users, creators, turns and threads', () => {
    const first = installationKey(origin, 'msg', 1)
    expect(first).toBe(installationKey(origin, 'msg', 1))
    expect(first).not.toBe(installationKey(origin, 'msg', 2))
    expect(first).not.toBe(installationKey(origin, 'later', 1))
    for (const key of Object.keys(origin))
        expect(first.startsWith(sourcePrefix({ ...origin, [key]: 'other' }))).toBe(false)
})
