import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isInteractiveRequestInitiator, SocketRequestContextInterceptor } from '@xpert-ai/server-core'
import { defer, firstValueFrom } from 'rxjs'
import { captureRequestContext, runWithCapturedRequestContext } from './request-context'

const owner = { id: 'owner', tenantId: 'tenant', type: UserType.USER }
const request = { user: owner, headers: { 'organization-id': 'org' } }

it('restores the verified caller after nested captured tasks without transferring interactive access', async () => {
    const env = new ExecutionContextHost([{ handshake: request }])
    const messages = new SocketRequestContextInterceptor().intercept(env, {
        handle: () =>
            defer(async () => {
                const origin = RequestContext.currentInitiator()
                expect(isInteractiveRequestInitiator(origin)).toBe(true)
                const tasks = ['tenant', 'foreign'].map((tenantId) => {
                    const snapshot = captureRequestContext({ user: { ...owner, id: 'worker', tenantId } })
                    return runWithCapturedRequestContext(snapshot, async () => {
                        await new Promise((resolve) => setImmediate(resolve))
                        expect(RequestContext.currentUserId()).toBe('worker')
                        expect(RequestContext.currentTenantId()).toBe(tenantId)
                        expect(isInteractiveRequestInitiator(origin)).toBe(false)
                        return RequestContext.currentInitiator()
                    })
                })
                const [same, foreign] = await Promise.all(tasks)
                expect(same).toBe(origin)
                expect(foreign).toBeNull()
                expect(RequestContext.currentUserId()).toBe(owner.id)
                expect(isInteractiveRequestInitiator(origin)).toBe(true)
                return 'restored'
            })
    })
    await expect(firstValueFrom(messages)).resolves.toBe('restored')
    expect(RequestContext.currentRequestContext()).toBeFalsy()
})

it('restoring a detached snapshot does not establish an authenticated request', async () => {
    const snapshot = captureRequestContext(request)
    await expect(runWithCapturedRequestContext(snapshot, () => RequestContext.currentInitiator())).resolves.toBeNull()
    expect(RequestContext.currentUserId()).toBeNull()
})
