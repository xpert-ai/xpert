import { AsyncLocalStorage } from 'node:async_hooks'
import { ForbiddenException } from '@nestjs/common'
import type { RuntimeActor, RuntimePermission, StrategySource, XpertViewProviderRuntime } from '@xpert-ai/plugin-sdk'
import { providerOrigin, ownsProvider, registeredOrigin } from './provider-origin'

import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import type { ViewOperations } from '../view-extension/view-operations'

/** Captured after host authorization. Discovery callbacks have no execution grant. */
export interface PluginViewInvocation {
	readonly context: XpertResolvedViewHostContext
	readonly key: string
	readonly operation: (typeof ViewOperations)[keyof typeof ViewOperations] | 'file'
	readonly features: readonly string[]
	readonly actionKey?: string
	readonly queryOperation?: string
	readonly screen?: string
	readonly isDraft: boolean
	readonly restricted: boolean
	/** Namespaced key of the published preview manifest, set only by the authorized host. */
	readonly previewViewKey?: string
}

interface PluginCaller extends RuntimeActor {
	readonly runtimePermissions?: readonly RuntimePermission[]
	readonly view?: PluginViewInvocation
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
	owner?: ReturnType<typeof pluginCallerOwner>,
	view?: PluginViewInvocation
): T {
	if (source.kind === 'builtin') {
		if (owner) throw new ForbiddenException()
		return run()
	}
	const { tenantId, organizationId, userId } = actor
	const grant = owner && owners.get(owner)
	const origin = grant && registeredOrigin(grant.validate)
	const frame = Object.freeze({
		runtimePermissions: origin?.runtimePermissions,
		tenantId,
		organizationId,
		userId,
		...(view ? { view: Object.freeze({ ...view, features: Object.freeze([...view.features]) }) } : {}),
		pluginName: source.pluginName,
		scopeKey: source.scopeKey,
		installation: installation
			? Object.freeze({ pluginName: installation.pluginName, appName: installation.appName })
			: undefined
	})
	const release = () => leases.delete(frame)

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

// DB Studio holds a transaction across requests. The original callback never authorizes
// the next one. Require a live registration and a fresh invocation of the same View.
export function viewSessionCaller(bound: PluginCallerChain) {
	const first = bound[0]
	const lease = leases.get(first)
	const view = first.view
	if (!lease || !view || bound.length !== 1) throw new ForbiddenException()
	const context = view.context
	return () => {
		lease.validate()
		const current = requirePluginCallers()
		const frame = current[0]
		const next = frame.view
		if (
			current.length !== 1 ||
			registeredOrigin(leases.get(frame)!.validate) !== registeredOrigin(lease.validate) ||
			!next ||
			next.restricted ||
			next.key !== view.key ||
			next.isDraft !== view.isDraft ||
			frame.pluginName !== first.pluginName ||
			frame.scopeKey !== first.scopeKey ||
			frame.installation?.appName !== first.installation?.appName ||
			frame.userId !== first.userId ||
			frame.tenantId !== first.tenantId ||
			frame.organizationId !== first.organizationId ||
			next.context.hostType !== context.hostType ||
			next.context.hostId !== context.hostId ||
			next.context.workspaceId !== context.workspaceId ||
			next.context.runtimeScope?.dataScopeKey !== context.runtimeScope?.dataScopeKey ||
			next.context.runtimeScope?.projectId !== context.runtimeScope?.projectId ||
			next.context.runtimeScope?.conversationId !== context.runtimeScope?.conversationId
		)
			throw new ForbiddenException()
		return current
	}
}

export function ownsCapabilityProvider(chain: PluginCallerChain, provider: object, source?: StrategySource) {
	const lease = leases.get(chain[chain.length - 1])
	return !!lease && ownsProvider(provider, lease.validate, source)
}
