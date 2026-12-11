import type { PluginContext, XpertPlugin, XpertTemplateContribution } from '@xpert-ai/plugin-sdk'
import { applicationPluginDependencies, templatePluginDependencies } from './application-plugin-metadata'

const template: XpertTemplateContribution = {
	key: 'assistant',
	dependencies: {
		plugins: ['app', 'connection'],
		versions: [{ pluginName: 'connection', version: '^2' }],
		toolsets: [{ pluginName: 'tools', provider: 'provider', templateNodeKey: 'node' }],
		skills: [{ source: { kind: 'agent-plugin', name: 'skill' }, componentKey: 'skill' }]
	}
}

it('merges app-only prerequisites, plugin prerequisites and selected assistant dependencies', async () => {
	const plugin: XpertPlugin = {
		meta: {
			name: 'app',
			displayName: 'App',
			description: 'App',
			author: 'Test',
			version: '1.0.0',
			category: 'tools',
			dependencies: [{ pluginName: 'runtime' }],
			targetAppMeta: {
				xpert: {
					marketplace: {
						contents: [
							{
								type: 'app',
								name: 'app',
								appConfig: {
									scope: 'organization',
									assistantTemplateKey: 'assistant',
									pluginDependencies: [{ pluginName: 'extra', version: '^1' }],
									workspace: { mode: 'dedicated', name: 'workspace' }
								}
							}
						]
					}
				}
			}
		},
		templates: [template, { key: 'unrelated', dependencies: { plugins: ['ignore'] } }],
		register: jest.fn()
	}
	const dependencies = await applicationPluginDependencies(plugin, {} as PluginContext, 'app')
	expect(dependencies.map((item) => item.pluginName)).toEqual([
		'runtime',
		'extra',
		'connection',
		'connection',
		'tools'
	])
	expect(dependencies).not.toContainEqual({ pluginName: 'app' })
})

it('keeps Agent Plugin package sources separate from platform plugin dependencies', () => {
	expect(
		templatePluginDependencies({
			key: 'test',
			dependencies: {
				skills: [
					{
						pluginName: 'not-platform',
						source: { kind: 'agent-plugin', name: 'agent-package' },
						componentKey: 'skill'
					}
				]
			}
		})
	).toEqual([])
})
