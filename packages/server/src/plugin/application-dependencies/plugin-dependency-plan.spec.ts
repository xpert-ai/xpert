import { maxSatisfying } from 'semver'
import {
	resolvePluginDependencyPlan,
	parsePluginDependencies,
	type DependencyCandidate
} from './plugin-dependency-plan'

const candidate = (
	name: string,
	dependencies: DependencyCandidate['dependencies'] = [],
	version = '1.0.0'
): DependencyCandidate => ({
	pluginName: name,
	dependencies,
	version,
	installed: false,
	ready: false,
	level: 'organization'
})

describe('application dependency closure', () => {
	it('reuses installed prereleases for the root and unconstrained dependencies', async () => {
		const read = jest.fn(async (name: string) => ({
			...candidate(name, name === 'app' ? [{ pluginName: 'shared' }] : [], '0.10.1-local.8'),
			installed: true,
			ready: true
		}))
		const plan = await resolvePluginDependencyPlan('app', read)
		expect(plan.map((item) => item.pluginName)).toEqual(['shared', 'app'])
		expect(read).toHaveBeenCalledTimes(2)
	})

	it.each(['^0.10.0', '>=0.0.0', '0.10.1'])(
		'still enforces the explicit range %s on prereleases',
		async (version) => {
			await expect(
				resolvePluginDependencyPlan('app', async (name) =>
					name === 'app'
						? candidate(name, [{ pluginName: 'shared' }, { pluginName: 'shared', version }])
						: { ...candidate(name, [], '0.10.1-local.8'), installed: true }
				)
			).rejects.toThrow('incompatible')
		}
	)

	it('keeps fresh prerelease selection and invalid installed versions out of wildcard resolution', async () => {
		await expect(
			resolvePluginDependencyPlan('app', async (name) => candidate(name, [], '0.10.1-local.8'))
		).rejects.toThrow('incompatible')
		await expect(
			resolvePluginDependencyPlan('app', async (name) => ({ ...candidate(name, [], 'unknown'), installed: true }))
		).rejects.toThrow('incompatible')
	})

	it('deduplicates a recursive diamond and orders dependencies first', async () => {
		const items = {
			app: candidate('app', [{ pluginName: 'a' }, { pluginName: 'b' }]),
			a: candidate('a', [{ pluginName: 'shared' }]),
			b: candidate('b', [{ pluginName: 'shared' }]),
			shared: candidate('shared')
		}
		const read = jest.fn(async (name: string) => items[name as keyof typeof items])
		const plan = await resolvePluginDependencyPlan('app', read)
		expect(plan.map((item) => item.pluginName)).toEqual(['shared', 'a', 'b', 'app'])
		expect(read).toHaveBeenCalledTimes(4)
	})

	it('intersects constraints discovered on different branches, including OR ranges', async () => {
		const read = async (name: string, range: string) => {
			if (name === 'app')
				return candidate(name, [{ pluginName: 'shared', version: '^1 || ^2' }, { pluginName: 'b' }])
			if (name === 'b') return candidate(name, [{ pluginName: 'shared', version: '<2' }])
			return candidate(name, [], maxSatisfying(['1.5.0', '2.1.0'], range)!)
		}
		expect(
			(await resolvePluginDependencyPlan('app', read)).find((item) => item.pluginName === 'shared')?.version
		).toBe('1.5.0')
	})

	it('rejects incompatible installed versions and cycles before activation', async () => {
		await expect(
			resolvePluginDependencyPlan('app', async (name) =>
				name === 'app'
					? candidate(name, [{ pluginName: 'old', version: '^2' }])
					: { ...candidate(name), installed: true }
			)
		).rejects.toThrow('incompatible')
		await expect(
			resolvePluginDependencyPlan('app', async (name) =>
				candidate(name, [{ pluginName: name === 'app' ? 'child' : 'app' }])
			)
		).rejects.toThrow('cycle')
	})

	it.each([
		[{ pluginName: '--registry' }],
		[{ pluginName: 'valid', version: 'https://example.com/package.tgz' }],
		[{ pluginName: 'valid', extra: true }]
	])('rejects unsafe dependency declarations', (input) => {
		expect(() => parsePluginDependencies(input)).toThrow()
	})
})
