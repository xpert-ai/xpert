import { resolvePluginRuntimeRevision } from '../plugin-runtime-revision'
import { dependencyMessage } from './dependency-errors'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { createPluginLogger, RequestContext, type PluginContext, type XpertPlugin } from '@xpert-ai/plugin-sdk'
import { getPluginApplicationScopes, type PluginMarketplaceAppConfig } from '@xpert-ai/contracts'
import { PluginInstanceService } from '../plugin-instance.service'
import { PluginManagementService } from '../plugin-management.service'
import { resolvePluginLevel, type PluginInstance } from '../plugin-instance.entity'
import {
	assertPluginSdkCompatibility,
	fetchRegistryPluginManifest,
	readInstalledPluginManifest
} from '../plugin-sdk-versioning'
import { getOrganizationPluginPath } from '../organization-plugin.store'
import { getCodeRuntimeName, getCodeWorkspacePath } from '../source-config'
import { loadPlugin } from '../plugin-loader'
import { normalizePluginName } from '../types'
import { applicationConfig, applicationPluginDependencies } from './application-plugin-metadata'
import { parsePluginDependencies, satisfiesPluginDependency, type DependencyCandidate } from './plugin-dependency-plan'

@Injectable()
export class ApplicationPluginSource {
	constructor(
		private readonly instances: PluginInstanceService,
		private readonly management: PluginManagementService,
		private readonly moduleRef: ModuleRef
	) {}

	async read(
		name: string,
		range: string,
		appName?: string,
		fallback?: PluginMarketplaceAppConfig,
		installedOnly = false,
		installVersion?: string
	): Promise<DependencyCandidate> {
		const organizationId = RequestContext.getOrganizationId()
		const visible = await this.instances.findVisibleInOrganization(organizationId)
		const installed = visible
			.filter((item) => normalizePluginName(item.packageName ?? item.pluginName) === name)
			.sort(
				(a, b) => Number(b.organizationId === organizationId) - Number(a.organizationId === organizationId)
			)[0]
		const loaded = this.management.findLoadedPlugin(name, organizationId, true)
		if (installed || loaded) {
			const loadedPlugin: XpertPlugin | undefined = loaded?.instance
			const version = installed?.version ?? loadedPlugin?.meta.version
			if (!version || !satisfiesPluginDependency({ version, installed: true }, range))
				throw new BadRequestException(
					dependencyMessage('Conflict', { pluginName: name, version: version ?? 'unknown', range })
				)
			const baseDir = installed ? await this.baseDir(installed) : loaded!.baseDir
			const manifest = readInstalledPluginManifest(name, baseDir)
			const useLoaded =
				loadedPlugin &&
				loadedPlugin.meta.version === version &&
				(!installed ||
					((installed.scopeKey ?? installed.organizationId) === (loaded.scopeKey ?? loaded.organizationId) &&
						installed.source === loaded.source &&
						getCodeRuntimeName(installed.sourceConfig) === getCodeRuntimeName(loaded.sourceConfig) &&
						resolvePluginRuntimeRevision(installed) === resolvePluginRuntimeRevision(loaded)))
			const plugin = useLoaded
				? loadedPlugin
				: await loadPlugin(name, {
						basedir: baseDir,
						source: installed?.source,
						workspacePath: getCodeWorkspacePath(installed?.sourceConfig),
						codeLoadMode: installed?.source === 'code' ? 'staged-package' : undefined
					})
			const context: PluginContext = useLoaded
				? loaded!.ctx
				: {
						module: this.moduleRef,
						config: installed ? this.instances.getConfig(installed) : {},
						tenantId: RequestContext.currentTenantId(),
						organizationId,
						logger: createPluginLogger('ApplicationPluginMetadata'),
						resolve: () => {
							throw new Error('Plugin metadata cannot resolve runtime services before activation')
						}
					}
			if (
				appName &&
				!getPluginApplicationScopes(applicationConfig(plugin.meta, appName).scope).includes('organization')
			) {
				throw new BadRequestException(dependencyMessage('Scope'))
			}
			return {
				pluginName: name,
				version,
				level: resolvePluginLevel(installed?.level ?? plugin.meta.level),
				installed: true,
				ready: !!useLoaded,
				dependencies: [
					...parsePluginDependencies(manifest.xpert?.plugin?.dependencies ?? []),
					...(await applicationPluginDependencies(plugin, context, appName))
				]
			}
		}
		if (installedOnly) throw new NotFoundException(dependencyMessage('NotInstalled', { pluginName: name }))
		const manifest = await fetchRegistryPluginManifest(
			name,
			installVersion ?? (range === '*' ? 'latest' : range)
		).catch(() => {
			throw new BadRequestException(dependencyMessage('Metadata', { pluginName: name }))
		})
		const compatibility = assertPluginSdkCompatibility(manifest, { expectedPackageName: name })
		if (!compatibility.version) throw new BadRequestException(dependencyMessage('Version', { pluginName: name }))
		return {
			pluginName: name,
			version: compatibility.version,
			level: resolvePluginLevel(compatibility.level),
			installed: false,
			ready: false,
			dependencies: [
				...parsePluginDependencies(manifest.xpert?.plugin?.dependencies ?? []),
				...parsePluginDependencies(fallback?.pluginDependencies ?? [])
			]
		}
	}

	private async baseDir(instance: PluginInstance) {
		return getOrganizationPluginPath(
			instance.organizationId,
			getCodeRuntimeName(instance.sourceConfig) ?? instance.pluginName,
			{
				tenantId: instance.tenantId,
				defaultTenantId: await this.instances.getDefaultTenantId(),
				scopeKey: instance.scopeKey
			}
		)
	}
}
