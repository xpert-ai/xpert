import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { defer, firstValueFrom, Observable, of, throwError } from 'rxjs'
import { RequestContext as LegacyContext } from '../../core/context/request-context'
import { isInteractiveRequestInitiator } from '../../core/context/request-initiator'
import { runWithPlatformRequestTask } from '../../core/context/platform-request-context'
import { SocketRequestContextInterceptor } from './socket-request-context.interceptor'

const request = {
	user: { id: 'person', type: UserType.USER, tenantId: 'tenant' },
	headers: { 'organization-id': 'org' }
}
const env = new ExecutionContextHost([{ handshake: request }])
const interceptor = new SocketRequestContextInterceptor()

function expectLiveContext() {
	expect(RequestContext.currentInitiatorId()).toBe('person')
	expect(isInteractiveRequestInitiator(RequestContext.currentInitiator())).toBe(true)
	expect(LegacyContext.currentRequest()).toBe(RequestContext.currentRequest())
}

it('establishes a fresh live request at each subscription and tears down each handler exactly once', () => {
	const close = jest.fn()
	const handle = jest.fn(() => {
		expectLiveContext()
		return new Observable((subscriber) => {
			expectLiveContext()
			subscriber.next(RequestContext.currentRequestContext())
			return close
		})
	})
	const messages = interceptor.intercept(env, { handle })
	expect(handle).not.toHaveBeenCalled()
	const values: unknown[] = []
	const first = messages.subscribe((value) => values.push(value))
	const second = messages.subscribe((value) => values.push(value))
	expect(values).toHaveLength(2)
	expect(values[0]).not.toBe(values[1])
	expect(RequestContext.currentInitiator()).toBeNull()
	expect(LegacyContext.currentRequest()).toBeNull()
	first.unsubscribe()
	first.unsubscribe()
	expect(close).toHaveBeenCalledTimes(1)
	expect(second.closed).toBe(false)
	second.unsubscribe()
	expect(close).toHaveBeenCalledTimes(2)
})

it('forwards synchronous handler failures and stream errors to the subscriber and restores both contexts', async () => {
	const error = new Error('handler failed')
	for (const handle of [
		() => {
			throw error
		},
		() => throwError(() => error)
	]) {
		await expect(firstValueFrom(interceptor.intercept(env, { handle }))).rejects.toBe(error)
		expect(RequestContext.currentInitiator()).toBeNull()
		expect(LegacyContext.currentRequest()).toBeNull()
	}
	await expect(firstValueFrom(interceptor.intercept(env, { handle: () => of('ok') }))).resolves.toBe('ok')
})

it('propagates task failures and restores both outer stores without granting a nested task interactive access', async () => {
	const error = new Error('task failed')
	const handle = () =>
		defer(async () => {
			const outer = RequestContext.currentRequestContext()
			for (const fail of [
				() => {
					throw error
				},
				() => Promise.reject(error)
			]) {
				await expect(
					runWithPlatformRequestTask(request, () => {
						expect(RequestContext.currentInitiator()).toBeNull()
						expect(LegacyContext.currentRequest()).toBe(request)
						expect(RequestContext.currentRequest()).toBe(request)
						return fail()
					})
				).rejects.toBe(error)
				expect(RequestContext.currentRequestContext()).toBe(outer)
				expectLiveContext()
			}
			return 'done'
		})
	await expect(firstValueFrom(interceptor.intercept(env, { handle }))).resolves.toBe('done')
})
