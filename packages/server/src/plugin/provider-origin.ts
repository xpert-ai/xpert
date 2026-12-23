import { ForbiddenException } from '@nestjs/common'
import type { RuntimePermission, StrategySource } from '@xpert-ai/plugin-sdk'

type Origin = {
	readonly name: string
	readonly version: string
	readonly scopeKey: string
	readonly runtimePermissions?: readonly RuntimePermission[]
	readonly active: () => boolean
}

// Registration belongs to the loader. Never export the writer through the SDK or the server barrel.
const registrations = new WeakMap<object, Set<Origin>>()
const instances = new WeakMap<object, Origin>()

export function recordProviderOrigin(target: object, origin: Origin) {
	const tokens = registrations.get(target) ?? new Set<Origin>()
	for (const token of tokens) if (!token.active()) tokens.delete(token)
	tokens.add(origin)
	registrations.set(target, tokens)
}

function origins(provider: object) {
	return registrations.get(provider) ?? registrations.get(Object.getPrototypeOf(provider)?.constructor)
}

/** Pin an instance to one loader generation. Strategy metadata alone grants no authority. */
export function providerOrigin(provider: object, source: StrategySource) {
	const registered = origins(provider)
	if (source.kind === 'builtin') {
		if (registered || instances.has(provider)) throw new ForbiddenException('PLUGIN_ORIGIN_INVALID')
		return undefined
	}
	const candidates = [...(registered ?? [])].filter(
		(origin) =>
			origin.name === source.pluginName &&
			origin.scopeKey === source.scopeKey &&
			(!source.pluginVersion || source.pluginVersion === origin.version) &&
			origin.active()
	)
	const pinned = instances.get(provider)
	const selected = candidates.length === 1 ? candidates[0] : undefined
	if (selected && !pinned) instances.set(provider, selected)
	const validate = () => {
		if (!selected || selected !== instances.get(provider) || !selected.active())
			throw new ForbiddenException('PLUGIN_ORIGIN_INVALID')
	}
	if (selected) leasesByValidator.set(validate, selected)
	return validate
}

export function ownsProvider(provider: object, validate: () => void, source?: StrategySource) {
	const record = leasesByValidator.get(validate)
	if (!record?.active()) return false
	// A constructor can be shared across installations. Prefer the selected strategy's actual source.
	if (source) {
		const verify = providerOrigin(provider, source)
		if (!verify) return false
		verify()
	}
	const pinned = instances.get(provider)
	if (pinned) return pinned === record
	// A plain capability has no strategy registry. Only a unique live registration can identify it.
	const active = [...(origins(provider) ?? [])].filter((origin) => origin.active())
	if (active.length !== 1 || active[0] !== record) return false
	instances.set(provider, record)
	return true
}

const leasesByValidator = new WeakMap<() => void, Origin>()

export function registeredOrigin(validate: () => void) {
	return leasesByValidator.get(validate)
}
