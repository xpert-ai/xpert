// The SDK and legacy CLS must see the same request for the entire callback.
// Starting a context alone grants no authority. Only an authenticated transport
// may bind a live initiator. Other adapters retain their own identity checks.
import { runWithRequestContext } from '@xpert-ai/plugin-sdk'
import type { IncomingHttpHeaders } from 'node:http'
import { runWithRequestContext as runWithLegacyContext } from './request-context.middleware'
import { bindAuthenticatedInitiator } from './request-initiator'

type PlatformRequest = Parameters<typeof runWithRequestContext>[0] & { headers: IncomingHttpHeaders }

function runWithPlatformRequestContext(request: PlatformRequest, next: () => void): void {
	runWithRequestContext(request, {}, () => runWithLegacyContext(request, next))
}

/** Subscribe synchronously so cancellation remains attached to the caller's subscriber. */
export function runWithAuthenticatedRequestContext(request: PlatformRequest, next: () => void): void {
	runWithPlatformRequestContext(request, () => {
		bindAuthenticatedInitiator()
		next()
	})
}

/** Run a verified adapter's task, including synchronous failures, inside both stores. */
export function runWithPlatformRequestTask<T>(request: PlatformRequest, task: () => T | Promise<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		runWithPlatformRequestContext(request, () => {
			Promise.resolve().then(task).then(resolve, reject)
		})
	})
}
