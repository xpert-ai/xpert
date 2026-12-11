import { dependencyMessage } from './dependency-errors'
import type { PluginDependency, PluginMarketplaceAppConfig, PluginMeta } from '@xpert-ai/contracts'
import type { PluginContext, XpertPlugin, XpertTemplateContribution } from '@xpert-ai/plugin-sdk'
import { BadRequestException } from '@nestjs/common'
import { z } from 'zod/v3'
import { pluginDependenciesSchema, parsePluginDependencies } from './plugin-dependency-plan'

const owner = z
	.object({ pluginName: z.string().optional(), source: z.object({ kind: z.string() }).passthrough().optional() })
	.passthrough()
const templateSchema = z
	.object({
		plugins: z.array(z.string()).optional(),
		versions: pluginDependenciesSchema.optional(),
		skills: z.array(owner).optional(),
		mcpServers: z.array(owner).optional(),
		hooks: z.array(owner).optional(),
		apps: z.array(owner).optional(),
		toolsets: z.array(owner).optional()
	})
	.passthrough()
const targetSchema = z.object({ requiredPlugins: z.array(z.string()).optional() }).passthrough()

export function applicationConfig(meta: PluginMeta, appName: string): PluginMarketplaceAppConfig {
	const app = meta.targetAppMeta?.xpert?.marketplace?.contents?.find(
		(entry) => entry.type === 'app' && entry.name === appName
	)
	if (!app?.appConfig)
		throw new BadRequestException(dependencyMessage('Definition', { app: `${meta.name}:${appName}` }))
	return app.appConfig
}

export async function applicationPluginDependencies(
	plugin: XpertPlugin,
	context: PluginContext,
	appName?: string
): Promise<PluginDependency[]> {
	const result = parsePluginDependencies(plugin.meta.dependencies ?? [])
	if (!appName) return result
	const config = applicationConfig(plugin.meta, appName)
	result.push(...parsePluginDependencies(config.pluginDependencies ?? []))
	const keys = new Set([
		config.assistantTemplateKey,
		...(config.assistantSuite?.roles.map((role) => role.templateKey) ?? []),
		...(config.assistantSuite?.standaloneAssistants?.map((role) => role.templateKey) ?? [])
	])
	const templates = Array.isArray(plugin.templates)
		? plugin.templates
		: ((await plugin.templates?.listTemplates(context)) ?? [])
	for (const summary of templates.filter((item) => keys.has(item.key))) {
		const template =
			!Array.isArray(plugin.templates) &&
			plugin.templates &&
			'kind' in plugin.templates &&
			plugin.templates.kind === 'catalog'
				? await plugin.templates.resolveTemplate(context, summary.key)
				: summary
		result.push(
			...templatePluginDependencies(template).filter((dependency) => dependency.pluginName !== plugin.meta.name)
		)
	}
	// Templates traditionally declare their own package as a prerequisite, not a graph edge.
	return result
}

export function templatePluginDependencies(template: XpertTemplateContribution): PluginDependency[] {
	const dependencies = templateSchema.parse(template.dependencies ?? {})
	const metadata = targetSchema.parse(template.targetAppMeta?.xpert ?? {})
	return parsePluginDependencies([
		...(dependencies.versions ?? []),
		...[...(dependencies.plugins ?? []), ...(metadata.requiredPlugins ?? [])].map((pluginName) => ({ pluginName })),
		...[dependencies.skills, dependencies.mcpServers, dependencies.hooks, dependencies.apps, dependencies.toolsets]
			.flatMap((items) => items ?? [])
			.filter((item) => item.pluginName && item.source?.kind !== 'agent-plugin')
			.map((item) => ({ pluginName: item.pluginName! }))
	])
}
