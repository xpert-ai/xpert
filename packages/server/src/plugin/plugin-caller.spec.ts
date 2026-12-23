import { ownsCapabilityProvider, pluginCallerOwner, requirePluginCallers, withPluginCaller } from './plugin-caller'
import { recordProviderOrigin } from './provider-origin'

const actor = { tenantId: 'tenant', organizationId: 'dept', userId: 'operator' }
const source = { kind: 'plugin' as const, pluginName: 'sample', scopeKey: 'global', pluginVersion: '1' }

function fixture() {
	class Provider {}
	let active = true
	recordProviderOrigin(Provider, {
		name: source.pluginName,
		version: '1',
		scopeKey: source.scopeKey,
		active: () => active
	})
	const instance = new Provider()
	const owner = pluginCallerOwner(instance, source)
	const invoke = <T>(run: () => T) => withPluginCaller(source, actor, run, undefined, owner)
	return {
		owner,
		invoke,
		instance,
		expire: () => {
			active = false
		}
	}
}

describe('host-issued plugin caller', () => {
	it('denies missing, unregistered, forged and mismatched provider grants', () => {
		const { owner, instance } = fixture()
		const read = () => requirePluginCallers()
		for (const untrusted of [undefined, {}, pluginCallerOwner({}, source)]) {
			expect(() => withPluginCaller(source, actor, read, undefined, untrusted)).toThrow()
		}
		for (const mismatch of [{ pluginName: 'foreign' }, { pluginVersion: '2' }, { scopeKey: 'other' }]) {
			expect(() => withPluginCaller({ ...source, ...mismatch }, actor, read, undefined, owner)).toThrow()
		}
		expect(() => pluginCallerOwner(instance, { kind: 'builtin', scopeKey: source.scopeKey })).toThrow()
	})
	it('rejects ambiguous providers and keeps instances pinned across scopes and reloads', () => {
		class Shared {}
		let active = true
		const original = { name: source.pluginName, scopeKey: source.scopeKey, version: '1', active: () => active }
		const other = { ...original, scopeKey: 'other', active: () => true }
		recordProviderOrigin(Shared, original)
		recordProviderOrigin(Shared, other)
		const strategy = new Shared()
		const service = new Shared()
		const check = (run: () => void) =>
			withPluginCaller(source, actor, run, undefined, pluginCallerOwner(new Shared(), source))
		check(() => {
			const chain = requirePluginCallers()
			expect(ownsCapabilityProvider(chain, service)).toBe(false)
			expect(ownsCapabilityProvider(chain, strategy, { ...source, scopeKey: 'other' })).toBe(false)
			expect(ownsCapabilityProvider(chain, strategy)).toBe(false)
			expect(ownsCapabilityProvider(chain, service, source)).toBe(true)
		})
		active = false
		recordProviderOrigin(Shared, { ...original, active: () => true })
		check(() => {
			const chain = requirePluginCallers()
			expect(ownsCapabilityProvider(chain, service)).toBe(false)
			expect(() => ownsCapabilityProvider(chain, service, source)).toThrow()
			expect(ownsCapabilityProvider(chain, new Shared(), source)).toBe(true)
		})
	})
	it('revokes an existing frame on unload even when the class is registered again', () => {
		const { invoke, instance, expire } = fixture()
		invoke(() => {
			expect(requirePluginCallers()).toHaveLength(1)
			expire()
			recordProviderOrigin(instance.constructor, {
				name: source.pluginName,
				scopeKey: source.scopeKey,
				version: '1',
				active: () => true
			})
			expect(() => requirePluginCallers()).toThrow()
			const stale = pluginCallerOwner(instance, source)
			expect(() => withPluginCaller(source, actor, () => requirePluginCallers(), undefined, stale)).toThrow()
		})
	})
	it.each(['return', 'throw', 'resolve', 'reject'])('expires detached callbacks after %s', async (mode) => {
		const { invoke } = fixture()
		let detached: Promise<boolean>
		const result = () =>
			invoke(() => {
				detached = new Promise((resolve) =>
					setImmediate(() => {
						try {
							requirePluginCallers()
							resolve(false)
						} catch {
							resolve(true)
						}
					})
				)
				if (mode === 'throw') throw Error('callback')
				if (mode === 'reject') return Promise.reject(Error('callback'))
				if (mode === 'resolve') return Promise.resolve()
			})
		if (mode === 'throw') expect(result).toThrow('callback')
		else if (mode === 'reject') await expect(result()).rejects.toThrow('callback')
		else await result()
		expect(await detached!).toBe(true)
	})
	it('isolates concurrent frames and preserves every enclosing caller', async () => {
		const { invoke, owner } = fixture()
		await Promise.all(
			['a', 'b'].map((userId) =>
				withPluginCaller(
					source,
					{ ...actor, userId },
					async () => {
						const bound = requirePluginCallers()
						await Promise.resolve()
						expect(requirePluginCallers(bound)[0].userId).toBe(userId)
						invoke(() => expect(requirePluginCallers(bound)).toHaveLength(2))
						expect(Object.isFrozen(bound[0])).toBe(true)
					},
					undefined,
					owner
				)
			)
		)
	})
})
