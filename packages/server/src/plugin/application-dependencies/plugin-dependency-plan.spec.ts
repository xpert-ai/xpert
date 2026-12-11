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
