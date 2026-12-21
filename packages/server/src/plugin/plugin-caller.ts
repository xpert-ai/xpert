import { AsyncLocalStorage } from 'node:async_hooks'
import { ForbiddenException } from '@nestjs/common'
import type { RuntimeActor, StrategySource, XpertViewProviderRuntime } from '@xpert-ai/plugin-sdk'
import { providerOrigin, ownsProvider } from './provider-origin'

interface PluginCaller extends RuntimeActor {
	readonly pluginName: string
	readonly scopeKey: string
	readonly installation?: Readonly<{ pluginName: string; appName: string }>
}

export type PluginCallerChain = readonly PluginCaller[]
export const VIEW_RUNTIME_FACTORY = Symbol('VIEW_RUNTIME_FACTORY')
export interface ViewRuntimeFactory {
	create(): XpertViewProviderRuntime
}

const callers = new AsyncLocalStorage<PluginCallerChain>()
const owners = new WeakMap<object, { source: StrategySource; validate(): void }>()
const leases = new WeakMap<PluginCaller, { validate(): void }>()

export function pluginCallers(): PluginCallerChain {
	return callers.getStore() ?? []
}

/** An invocation may narrow its parent's grant but cannot borrow a sibling or expired grant. */
export function requirePluginCallers(bound?: PluginCallerChain): PluginCallerChain {
	const chain = pluginCallers()
	if (!chain.length || bound?.some((frame, index) => chain[index] !== frame)) throw new ForbiddenException()
	for (const frame of chain) {
		const lease = leases.get(frame)
		if (!lease) throw new ForbiddenException()
		lease.validate()
	}
	return chain
}

export function pluginCallerOwner(provider: object, source: StrategySource) {
	const validate = providerOrigin(provider, source)
	if (!validate) return undefined
	const owner = Object.freeze({})
	owners.set(owner, { source: Object.freeze({ ...source }), validate })
	return owner
}

/** The host accepts only the registered provider and the authenticated execution identity. */
export function withPluginCaller<T>(
	source: StrategySource,
	actor: RuntimeActor,
	run: () => T,
	installation?: PluginCaller['installation'] | null,
	owner?: ReturnType<typeof pluginCallerOwner>
): T {
	if (source.kind === 'builtin') {
		if (owner) throw new ForbiddenException()
		return run()
	}
	const { tenantId, organizationId, userId } = actor
	const frame = Object.freeze({
		tenantId,
		organizationId,
		userId,
		pluginName: source.pluginName,
		scopeKey: source.scopeKey,
		installation: installation
			? Object.freeze({ pluginName: installation.pluginName, appName: installation.appName })
			: undefined
	})
	const release = () => leases.delete(frame)
	const grant = owner && owners.get(owner)
	if (
		owner &&
		grant &&
		grant.source.kind === 'plugin' &&
		grant.source.pluginName === source.pluginName &&
		grant.source.scopeKey === source.scopeKey &&
		grant.source.pluginVersion === source.pluginVersion
	) {
		leases.set(frame, { validate: grant.validate })
	}
	return callers.run(Object.freeze([...pluginCallers(), frame]), () => {
		try {
			const result = run()
			if (result instanceof Promise) void result.then(release, release)
			else release()
			return result
		} catch (error) {
			release()
			throw error
		}
	})
}

export function ownsCapabilityProvider(chain: PluginCallerChain, provider: object) {
	const lease = leases.get(chain[chain.length - 1])
	return !!lease && ownsProvider(provider, lease.validate)
}
