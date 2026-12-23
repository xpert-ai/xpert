// Only the host can declare capability methods. SDK provider metadata alone never grants access.
import type { AIPermissionsEnum, PermissionsEnum } from '@xpert-ai/contracts'
import { RUNTIME_CAPABILITY_PROVIDER, type RuntimeCapabilityKey } from '@xpert-ai/plugin-sdk'

/** Authorization for one resource callback. Each invocation gets its own bindings. */
export type ResourceScope = Readonly<
	{ projectId?: string | null } & (
		| { operation: 'describe' }
		| { operation: 'read' | 'write'; path: string; resourceId: string }
		| { operation: 'session'; resourceId: string }
	)
>

type MethodPolicy = {
	readonly access: 'read' | 'write'
	/** Every listed business permission is required for the current user at invocation. */
	readonly permissions?: readonly (AIPermissionsEnum | PermissionsEnum)[]
	/** Omission keeps this method out of delegated resource callbacks. */
	readonly resource?: readonly ResourceScope['operation'][]
	/** Cap arguments where the host implementation accepts additional, private options. */
	readonly maxArgs?: number
}
type Operation<T> = {
	[K in keyof T]-?: NonNullable<T[K]> extends (...args: never[]) => unknown ? K : never
}[keyof T] &
	string

export interface CapabilityMethodDeclaration extends MethodPolicy {
	readonly key: RuntimeCapabilityKey<unknown>
	readonly group?: string
	readonly implementation: unknown
}

const declarations = new WeakMap<object, Map<string, CapabilityMethodDeclaration>>()
// Separate SDK copies share IDs. Only matching host prototypes supply methods.
const groups = new Map<string, Set<string>>()

/** Pin method names to the SDK contract without putting host authorization in the SDK. */
export function capabilityMethodFor<T extends object, G extends keyof T & string = never>(
	key: RuntimeCapabilityKey<T>,
	group?: G
) {
	type Api = [G] extends [never] ? T : NonNullable<T[G]>
	return function CapabilityMethod(policy: MethodPolicy) {
		return (prototype: Api & object, name: Operation<Api>, descriptor: PropertyDescriptor) => {
			const methods = declarations.get(prototype) ?? new Map<string, CapabilityMethodDeclaration>()
			if (typeof descriptor.value !== 'function' || methods.has(name) || name === 'constructor')
				throw new Error(`Invalid capability method '${name}'`)
			if (policy.maxArgs !== undefined && (!Number.isInteger(policy.maxArgs) || policy.maxArgs < 0))
				throw new Error('Invalid capability argument limit')
			const { permissions } = policy
			if (
				permissions !== undefined &&
				(!Array.isArray(permissions) ||
					!permissions.length ||
					[...permissions].some((permission) => typeof permission !== 'string' || !permission.trim()))
			)
				throw new Error('Invalid capability user permissions')
			if (group) {
				const names = groups.get(key.id) ?? new Set<string>()
				groups.set(key.id, names.add(group))
			}
			methods.set(
				name,
				Object.freeze({
					key,
					group,
					resource: policy.resource && Object.freeze([...policy.resource]),
					access: policy.access,
					permissions: permissions && Object.freeze([...permissions]),
					maxArgs: policy.maxArgs,
					implementation: descriptor.value
				})
			)
			declarations.set(prototype, methods)
		}
	}
}

function providerKey(provider: object): RuntimeCapabilityKey<unknown> | undefined {
	const ctor = Object.getPrototypeOf(provider)?.constructor
	return ctor && Reflect.getOwnMetadata(RUNTIME_CAPABILITY_PROVIDER, ctor)
}

function declaredMethods(provider: object, key: RuntimeCapabilityKey<unknown>, group?: string) {
	const target = group ? Object.getOwnPropertyDescriptor(provider, group)?.value : provider
	if (!target || typeof target !== 'object') return undefined
	const proto = Object.getPrototypeOf(target)
	const methods = declarations.get(proto)
	if (!methods) return undefined
	for (const [name, entry] of methods) {
		if (
			entry.key.id !== key.id ||
			entry.group !== group ||
			Object.prototype.hasOwnProperty.call(target, name) ||
			Object.getOwnPropertyDescriptor(proto, name)?.value !== entry.implementation
		)
			return undefined
	}
	return methods
}

/** Return a separate map so a caller cannot modify the host's declarations. */
export function capabilityMethodsOf(provider: object, id?: string) {
	const key = providerKey(provider)
	if (!key || (id !== undefined && key.id !== id)) return
	const methods = new Map<string, CapabilityMethodDeclaration>()
	for (const group of [undefined, ...(groups.get(key.id) ?? [])]) {
		for (const [name, entry] of declaredMethods(provider, key, group) ?? []) {
			methods.set(group ? `${group}.${name}` : name, entry)
		}
	}
	return methods.size ? methods : undefined
}
