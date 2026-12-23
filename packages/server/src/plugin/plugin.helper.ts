import { snapshotRuntimePermissions } from './runtime-permissions'
import { recordProviderOrigin } from './provider-origin'
import {
	hasImmutableArtifact,
	markImmutableArtifact,
	missingImmutableArtifact
} from './installation/immutable-artifact'
/**
 * Invariants:
 * - Startup restore and runtime install must converge on the same staged plugin path semantics.
 * - Local code plugins with a persisted workspace path should be restaged before load so restarts do not depend on stale copies.
 * - Non-code plugins continue to install through the organization plugin store and keep load-failure tracking centralized here.
 */
import { runPluginStartupStep, PluginStartupTimeoutError } from './plugin-startup-step'
import { isNotEmpty } from '@xpert-ai/server-common'
import { getConfig } from '@xpert-ai/server-config'
import { DynamicModule, Type, Logger } from '@nestjs/common'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { ModuleRef, NestContainer } from '@nestjs/core'
import {
	PLUGIN_LEVEL,
	PluginLevel,
	PluginSdkCompatibilityWarning,
	PluginSourceConfig,
	IRuntimePluginFailureIsolation
} from '@xpert-ai/contracts'
import {
	getErrorMessage,
	resolveStrategyMetadataTarget,
	GLOBAL_ORGANIZATION_SCOPE,
	ORGANIZATION_METADATA_KEY,
	PLUGIN_METADATA,
	PLUGIN_METADATA_KEY,
	PLUGIN_VERSION_METADATA_KEY,
	XPERT_TOOL_PROVIDER_METADATA,
	PluginLifecycleMethods
} from '@xpert-ai/plugin-sdk'
import {
	getOrganizationManifestPath,
	getOrganizationPluginPath,
	getOrganizationPluginRoot,
	installOrganizationPlugins,
	OrganizationPluginStoreOptions,
	stagePackageDirectoryPlugin,
	stageWorkspacePlugin
} from './organization-plugin.store'
import {
	isClassProvider,
	isExistingProvider,
	isFactoryProvider,
	isValueProvider,
	LoadedPluginRecord,
	normalizePluginName
} from './types'
import { discoverPlugins } from './plugin-discovery'
import { loadPlugin } from './plugin-loader'
import { inspectConfig } from './config'
import { createPluginContext } from './lifecycle'
import { resolvePluginLevel } from './plugin-instance.entity'
import { getCodePackageDir, getCodeRuntimeName, getCodeWorkspacePath } from './source-config'
import { findWorkspacePluginDirectory } from './plugin-sdk-versioning'
import { getPluginScopeLogLabel, resolvePluginScope } from './plugin-scope'
import {
	validatePluginEntityTableNames,
	registerPluginEntityOwnership,
	assertCompatiblePluginEntities
} from './plugin-entity-policy'
import { assertPluginArtifactNamespaceAvailable } from './plugin-install-policy'
import { resolvePluginRuntimeRevision } from './plugin-runtime-revision'
import {
	declaredPluginProviders,
	PluginProviderPreflightError,
	preflightPluginProviders
} from './plugin-provider-preflight'

/**
 * Get plugin classes from an array of plugins by reflecting metadata.
 * @param plugins An array of plugins containing metadata.
 * @param metadataKey The metadata key to retrieve from plugins.
 * @returns An array of classes obtained from the provided plugins and metadata key.
 */
function getClassesFromPlugins(plugins: Array<Type<any> | DynamicModule>, metadataKey: string): Array<Type<any>> {
	if (!plugins) {
		return []
	}

	return plugins.flatMap((plugin: Type<any> | DynamicModule) => reflectMetadata(plugin, metadataKey) ?? [])
}

/**
 * Get plugin entities classes from an array of plugins.
 * @param plugins An array of plugins containing entity metadata.
 * @returns An array of entity classes obtained from the provided plugins.
 */
export function getEntitiesFromPlugins(plugins?: Array<Type<any> | DynamicModule>): Array<Type<any>> {
	return getClassesFromPlugins(plugins, PLUGIN_METADATA.ENTITIES)
}

/**
 * Get subscribers from an array of plugins.
 * @param plugins An array of plugins containing subscriber metadata.
 * @returns An array of subscriber classes obtained from the provided plugins.
 */
export function getSubscribersFromPlugins(plugins?: Array<Type<any> | DynamicModule>): Array<Type<any>> {
	return getClassesFromPlugins(plugins, PLUGIN_METADATA.SUBSCRIBERS)
}

/**
 * Get plugin modules from an array of plugins.
 * @param plugins An array of plugins.
 * @returns An array of modules obtained from the provided plugins.
 */
export function getPluginModules(plugins: Array<Type<any> | DynamicModule>): Array<Type<any>> {
	return plugins.map((plugin: Type<any> | DynamicModule) => {
		if (isDynamicModule(plugin)) {
			const { module } = plugin
			return module
		}
		return plugin
	})
}

/**
 * Reflect metadata for a given metatype and metadata key.
 * @param metatype The type or dynamic module to reflect metadata from.
 * @param metadataKey The key for the metadata to be reflected.
 * @returns The metadata associated with the given key.
 */
function reflectMetadata(metatype: Type<any> | DynamicModule, metadataKey: string) {
	// Extract the module property if the metatype is a DynamicModule
	const target = isDynamicModule(metatype) ? metatype.module : metatype

	// Retrieve and return metadata for the specified key
	return Reflect.getMetadata(metadataKey, target)
}

/**
 * Checks if a plugin has a specific lifecycle method.
 * @param plugin The plugin instance to check.
 * @param lifecycleMethod The lifecycle method to check for.
 * @returns True if the plugin has the specified lifecycle method, false otherwise.
 */
export function hasLifecycleMethod<M extends keyof PluginLifecycleMethods>(
	plugin: any,
	lifecycleMethod: M
): plugin is { [key in M]: PluginLifecycleMethods[M] } {
	return typeof (plugin as any)[lifecycleMethod] === 'function'
}

/**
 * Checks if a given type is a DynamicModule.
 * @param type The type to check.
 * @returns True if the type is a DynamicModule, false otherwise.
 */
export function isDynamicModule(type: Type<any> | DynamicModule): type is DynamicModule {
	return !!(type as DynamicModule).module
}

/**
 * Reflects metadata from a dynamic module, extracting information about controllers, providers,
 * imports, and exports.
 * @param module The dynamic module to reflect metadata from.
 * @returns An object containing metadata information about controllers, providers, imports, and exports.
 */
export function reflectDynamicModuleMetadata(module: Type<any>) {
	return {
		controllers: reflectMetadata(module, MODULE_METADATA.CONTROLLERS) || [],
		providers: reflectMetadata(module, MODULE_METADATA.PROVIDERS) || [],
		imports: reflectMetadata(module, MODULE_METADATA.IMPORTS) || [],
		exports: reflectMetadata(module, MODULE_METADATA.EXPORTS) || []
	}
}

/**
 * Retrieves dynamic plugin modules based on the configuration.
 * @returns An array of DynamicModule instances extracted from the configuration.
 */
export function getDynamicPluginsModules(): DynamicModule[] {
	const plugins = getConfig().plugins

	return plugins
		.map((plugin: Type<any> | DynamicModule) => {
			const pluginModule = isDynamicModule(plugin) ? plugin.module : plugin
			const { imports, providers, exports } = reflectDynamicModuleMetadata(pluginModule)
			return {
				module: pluginModule,
				imports,
				exports,
				providers: [...providers]
			}
		})
		.filter(isNotEmpty)
}

export const loaded: LoadedPluginRecord[] = []
export interface PluginLoadFailureRecord {
	tenantId?: string | null
	organizationId: string
	scopeKey?: string
	pluginName: string
	packageName?: string
	code?: string
	isolation?: IRuntimePluginFailureIsolation
	error: string
}

export const loadFailures: PluginLoadFailureRecord[] = []
export const PLUGIN_SYSTEM_LEVEL_INSTALL_FORBIDDEN_CODE = 'plugin-system-level-install-forbidden'

class PluginLoadRejectedError extends Error {
	constructor(
		readonly code: string,
		message: string
	) {
		super(message)
		this.name = 'PluginLoadRejectedError'
	}
}

function hasPluginName(name: string | undefined | null): name is string {
	return typeof name === 'string' && !!name
}

function appendStageWorkspacePluginError(message: string, stageError?: string) {
	if (!stageError || message.includes(stageError)) {
		return message
	}

	return `${message} | stageWorkspacePlugin failed earlier: ${stageError}`
}

function getPluginLoadFailureCode(error: unknown) {
	return error instanceof PluginLoadRejectedError || error instanceof PluginProviderPreflightError
		? error.code
		: undefined
}

function resolveLoadedSourceConfig(
	source: LoadedPluginRecord['source'] | undefined,
	sourceConfig: PluginSourceConfig | null | undefined,
	workspacePath: string | undefined
): PluginSourceConfig | null {
	if (source !== 'code') {
		return sourceConfig ?? null
	}

	const loadedSourceConfig: PluginSourceConfig = sourceConfig ? { ...sourceConfig } : {}
	if (workspacePath && !getCodeWorkspacePath(loadedSourceConfig)) {
		loadedSourceConfig.workspacePath = workspacePath
	}

	return Object.keys(loadedSourceConfig).length ? loadedSourceConfig : null
}

export function upsertPluginLoadFailure(failure: PluginLoadFailureRecord) {
	const pluginName = normalizePluginName(failure.pluginName)
	const packageName = failure.packageName ? normalizePluginName(failure.packageName) : pluginName
	const failureScopeKey = failure.scopeKey ?? failure.organizationId
	const index = loadFailures.findIndex(
		(item) =>
			(item.scopeKey ?? item.organizationId) === failureScopeKey &&
			(item.pluginName === pluginName || item.packageName === packageName)
	)

	const next = {
		...failure,
		pluginName,
		packageName
	}

	if (index >= 0) {
		loadFailures.splice(index, 1, next)
	} else {
		loadFailures.push(next)
	}
}

export function clearPluginLoadFailure(organizationId: string, ...names: Array<string | undefined | null>) {
	const normalized = new Set(names.filter(hasPluginName).map((name) => normalizePluginName(name)))
	if (!normalized.size) {
		return
	}

	for (let i = loadFailures.length - 1; i >= 0; i--) {
		const item = loadFailures[i]
		if (
			(item.scopeKey ?? item.organizationId) === organizationId &&
			(normalized.has(item.pluginName) || (item.packageName && normalized.has(item.packageName)))
		) {
			loadFailures.splice(i, 1)
		}
	}
}

export function findPluginLoadFailure(organizationId: string, ...names: Array<string | undefined | null>) {
	const normalized = new Set(names.filter(hasPluginName).map((name) => normalizePluginName(name)))
	if (!normalized.size) {
		return undefined
	}

	return loadFailures.find(
		(item) =>
			(item.scopeKey ?? item.organizationId) === organizationId &&
			(normalized.has(item.pluginName) || (item.packageName && normalized.has(item.packageName)))
	)
}

/**
 * Collect providers from modules tagged with PLUGIN_METADATA_KEY/ORGANIZATION_METADATA_KEY.
 */
export function collectProvidersWithMetadata<TMeta = any>(
	moduleRef: ModuleRef,
	organizationId: string,
	pluginName: string,
	logger: Logger,
	beforeModuleIds?: Set<string>
) {
	logger.debug(`Collecting providers for plugin '${pluginName}' under organization '${organizationId}'`)
	const container = (moduleRef as unknown as { container?: NestContainer }).container
	if (!container?.getModules) return []

	const modules = Array.from(container.getModules().values()).filter(
		(module) => !beforeModuleIds || !beforeModuleIds.has(module.id)
	)
	const providers: any[] = []
	const seen = new Set<any>()

	logger.debug(`Scanning modules in the NestJS container...`)
	for (const module of modules) {
		const target = module.metatype ?? module.constructor
		const modPluginName = Reflect.getMetadata(PLUGIN_METADATA_KEY, target)
		const modOrganization = Reflect.getMetadata(ORGANIZATION_METADATA_KEY, target)

		if (modOrganization !== organizationId || modPluginName !== pluginName) {
			continue
		}

		logger.debug(
			`Module matches organization ${modOrganization} and plugin ${modPluginName} criteria. Collecting providers...`
		)
		for (const wrapper of module.providers?.values?.() ?? []) {
			const instance = wrapper.instance
			if (!instance || seen.has(instance)) continue

			logger.debug(`Collecting provider instance: ${instance.constructor.name}`)

			providers.push(instance)
			seen.add(instance)
		}
	}

	return providers
}

export interface XpertPluginModuleOptions extends OrganizationPluginStoreOptions {
	/** Tenant that owns this plugin scope. */
	tenantId?: string | null
	/** The organization scope for plugin discovery/loading. Defaults to 'global'. */
	organizationId?: string
	/** Internal runtime scope key for tenant-global isolation. */
	scopeKey?: string
	/** Default tenant id. Default tenant global plugins keep legacy scope/path behaviour. */
	defaultTenantId?: string | null
	/** Nest module context for resolving dependencies during registration. */
	module?: ModuleRef
	/** Override the plugin workspace root for the organization. Defaults to data/plugins/<orgId> when organizationId is set. */
	baseDir?: string
	/** Explicit list of plugin package names (takes precedence) */
	plugins?: {
		name: string
		runtimeName?: string
		restore?: boolean
		version?: string
		source?: LoadedPluginRecord['source']
		level?: PluginLevel
		sourceConfig?: PluginSourceConfig | null
	}[]
	/** Auto-discovery options (effective when plugins are not explicitly provided) */
	discovery?: { prefix?: string; manifestPath?: string }
	/** Configuration map injected by the main app (indexed by plugin name) */
	configs?: Record<string, unknown>
	/** Runtime install guard: false rejects system-level plugins before plugin.register() is called. */
	allowSystemPlugins?: boolean
	/**
	 * Copy/install the package into its immutable runtime directory without importing
	 * or registering its Nest module. Used for process-level system and tenant plugins that only become
	 * active after the API process restarts.
	 */
	stageOnly?: boolean
}

/**
 * Install and register plugins asynchronously for a given organization scope.
 * 1. Install plugins into the organization workspace.
 * 2. Load each plugin and merge its configuration defaults.
 * 3. Create a plugin context and register the plugin module.
 * 4. Tag the module and its providers with organization and plugin metadata.
 *
 * @param opts
 * @returns
 */
export async function registerPluginsAsync(opts: XpertPluginModuleOptions = {}, logger: Logger) {
	const organizationId = opts.organizationId ?? GLOBAL_ORGANIZATION_SCOPE
	const scope = resolvePluginScope({
		tenantId: opts.tenantId,
		organizationId,
		defaultTenantId: opts.defaultTenantId,
		scopeKey: opts.scopeKey
	})
	const scopeKey = scope.scopeKey
	const scopeOpts = {
		...opts,
		tenantId: scope.tenantId,
		organizationId,
		defaultTenantId: opts.defaultTenantId,
		scopeKey
	}
	const baseDirRoot =
		opts.baseDir ?? (opts.organizationId ? getOrganizationPluginRoot(organizationId, scopeOpts) : process.cwd())
	// A migrated plugin store may live under another checkout. Built-in source discovery
	// belongs to this host; the store is only the destination for runtime artifacts.
	const workspaceDiscoveryRoot = opts.baseDir ?? getConfig().assetOptions.serverRoot ?? process.cwd()

	const discoveryOptions = { ...opts.discovery }
	if (!discoveryOptions.manifestPath && opts.organizationId) {
		discoveryOptions.manifestPath = getOrganizationManifestPath(organizationId, scopeOpts)
	}

	const pluginNames: Array<{
		name: string
		runtimeName?: string
		restore?: boolean
		version?: string
		source?: LoadedPluginRecord['source']
		level?: PluginLevel
		sourceConfig?: PluginSourceConfig | null
		stageError?: string
		reuseArtifact?: boolean
	}> = opts.plugins?.length
		? opts.plugins
		: opts.discovery || opts.organizationId
			? discoverPlugins(baseDirRoot, discoveryOptions).map((plugin) => ({
					...plugin,
					source: plugin.source as LoadedPluginRecord['source'],
					level: undefined,
					sourceConfig: null
				}))
			: []

	for (const plugin of pluginNames) {
		if (!plugin.sourceConfig?.immutableRuntime) continue
		plugin.runtimeName ??= getCodeRuntimeName(plugin.sourceConfig)
		if (!plugin.runtimeName) {
			plugin.stageError = missingImmutableArtifact(plugin.name).message
			continue
		}
		const directory = getOrganizationPluginPath(organizationId, plugin.runtimeName, scopeOpts)
		plugin.reuseArtifact = hasImmutableArtifact(directory, normalizePluginName(plugin.name), plugin.runtimeName)
		if (plugin.restore && !plugin.reuseArtifact) plugin.stageError = missingImmutableArtifact(plugin.name).message
	}
	const markPrepared = (plugin: (typeof pluginNames)[number]) => {
		if (plugin.sourceConfig?.immutableRuntime && plugin.runtimeName && !plugin.stageError) {
			markImmutableArtifact(
				getOrganizationPluginPath(organizationId, plugin.runtimeName, scopeOpts),
				normalizePluginName(plugin.name),
				plugin.runtimeName
			)
		}
	}

	// Stage code plugins first to ensure their workspace paths are persisted and available for loading, and also to allow them to be included in the manifest for non-code plugin installs.
	for (const plugin of pluginNames) {
		if (plugin.source !== 'code' || plugin.reuseArtifact || plugin.stageError) {
			continue
		}

		const packageDir = getCodePackageDir(plugin.sourceConfig)
		if (packageDir) {
			try {
				await stagePackageDirectoryPlugin({
					organizationId,
					pluginName: plugin.runtimeName ?? plugin.name,
					expectedPackageName: normalizePluginName(plugin.name),
					packageDir,
					rootDir: opts.rootDir,
					manifestName: opts.manifestName,
					tenantId: scope.tenantId,
					defaultTenantId: opts.defaultTenantId,
					scopeKey
				})
				markPrepared(plugin)
			} catch (error) {
				plugin.stageError = getErrorMessage(error)
				console.error(error)
				logger.error(
					`Failed to stage uploaded package plugin ${plugin.name} for organization ${organizationId}: ${plugin.stageError}`,
					error instanceof Error ? error.stack : error
				)
			}
			continue
		}

		const workspacePath =
			getCodeWorkspacePath(plugin.sourceConfig) ??
			findWorkspacePluginDirectory(normalizePluginName(plugin.name), workspaceDiscoveryRoot)
		if (!workspacePath) {
			continue
		}

		try {
			await stageWorkspacePlugin({
				organizationId,
				pluginName: plugin.runtimeName ?? plugin.name,
				expectedPackageName: normalizePluginName(plugin.name),
				workspacePath,
				rootDir: opts.rootDir,
				manifestName: opts.manifestName,
				tenantId: scope.tenantId,
				defaultTenantId: opts.defaultTenantId,
				scopeKey
			})
			markPrepared(plugin)
		} catch (error) {
			plugin.stageError = getErrorMessage(error)
			console.error(error)
			logger.error(
				`Failed to stage workspace plugin ${plugin.name} for organization ${organizationId}: ${plugin.stageError}`,
				error instanceof Error ? error.stack : error
			)
		}
	}

	// Registry failures must reach callers before loading or publishing runtime requirements.
	for (const plugin of pluginNames.filter((plugin) => plugin.source !== 'code')) {
		try {
			if (plugin.reuseArtifact || plugin.stageError) continue
			await installOrganizationPlugins(organizationId, [plugin.name], {
				...scopeOpts,
				runtimeName: plugin.runtimeName,
				publishManifest: !plugin.sourceConfig?.immutableRuntime
			})
			markPrepared(plugin)
		} catch (error) {
			plugin.stageError = getErrorMessage(error)
		}
	}

	const errors: PluginLoadFailureRecord[] = []
	const modules: DynamicModule[] = []

	if (opts.stageOnly) {
		for (const plugin of pluginNames) {
			if (!plugin.stageError) {
				continue
			}
			errors.push({
				tenantId: scope.tenantId,
				organizationId,
				scopeKey,
				pluginName: normalizePluginName(plugin.name),
				packageName: normalizePluginName(plugin.name),
				error: plugin.stageError
			})
		}

		return {
			tenantId: scope.tenantId,
			organizationId,
			scopeKey,
			modules,
			errors
		}
	}

	for (const { name, runtimeName, level, source, sourceConfig, stageError } of pluginNames) {
		let preflightIdentity: IRuntimePluginFailureIsolation | undefined
		try {
			if ((source !== 'code' || sourceConfig?.immutableRuntime) && stageError) throw new Error(stageError)
			const pluginPathName = runtimeName ?? name
			const pluginBaseDir = opts.organizationId
				? getOrganizationPluginPath(organizationId, pluginPathName, scopeOpts)
				: baseDirRoot
			const configuredWorkspacePath = source === 'code' ? getCodeWorkspacePath(sourceConfig) : undefined
			const configuredPackageDir = source === 'code' ? getCodePackageDir(sourceConfig) : undefined
			const configuredRuntimeName = source === 'code' ? getCodeRuntimeName(sourceConfig) : undefined
			const workspacePath =
				source === 'code'
					? (configuredWorkspacePath ??
						(configuredPackageDir || configuredRuntimeName
							? undefined
							: findWorkspacePluginDirectory(normalizePluginName(name), workspaceDiscoveryRoot)))
					: undefined
			let sdkCompatibilityWarnings: PluginSdkCompatibilityWarning[] = []
			// 2) Load each plugin and merge its configuration defaults.
			const plugin = await runPluginStartupStep(name, 'import', () =>
				loadPlugin(name, {
					basedir: pluginBaseDir,
					source,
					workspacePath,
					codeLoadMode:
						source === 'code'
							? configuredWorkspacePath || configuredPackageDir || sourceConfig?.immutableRuntime
								? 'staged-package'
								: 'workspace-ts'
							: undefined,
					onCompatibilityWarnings: (warnings) => {
						sdkCompatibilityWarnings = warnings
					}
				})
			)
			const resolvedLevel = resolvePluginLevel(plugin.meta?.level ?? level)
			if (resolvedLevel === PLUGIN_LEVEL.SYSTEM && opts.allowSystemPlugins === false) {
				throw new PluginLoadRejectedError(
					PLUGIN_SYSTEM_LEVEL_INSTALL_FORBIDDEN_CODE,
					`System-level plugin "${plugin.meta?.name ?? name}" cannot be installed in this scope`
				)
			}
			if (resolvedLevel === PLUGIN_LEVEL.TENANT && !scope.isGlobal) {
				throw new Error(
					`Tenant-level plugin "${plugin.meta?.name ?? name}" must be loaded from its tenant-global scope`
				)
			}
			if (plugin.meta.artifactNamespace) {
				assertPluginArtifactNamespaceAvailable(loaded, {
					artifactNamespace: plugin.meta.artifactNamespace,
					pluginName: plugin.meta.name,
					packageName: name
				})
			}
			const permissions = plugin.permissions
			const runtimePermissions = snapshotRuntimePermissions(permissions)
			const cfgRaw = opts.configs?.[plugin.meta.name] ?? {}
			const { config: cfg } = inspectConfig(plugin.meta.name, cfgRaw, plugin.config)

			// 3) Create a plugin context and register the plugin module.
			// Construct a temporary ctx as a placeholder; the actual app instance will be completed after the app goes online
			const ctx = createPluginContext<any>(opts.module, plugin.meta.name, cfg, permissions ?? [], {
				tenantId: scope.tenantId,
				organizationId,
				scopeKey
			})
			const mod = await runPluginStartupStep(name, 'register', () => plugin.register(ctx))
			preflightIdentity = {
				stage: 'provider-preflight',
				version: plugin.meta.version,
				runtimeRevision: resolvePluginRuntimeRevision({ source, sourceConfig, baseDir: pluginBaseDir })
			}
			const providerClaims = preflightPluginProviders(
				mod,
				normalizePluginName(name),
				scopeKey,
				loaded.flatMap((item) => (item.providerClaims ? [item.providerClaims] : []))
			)
			const entities = getEntitiesFromPlugins([mod])
			const entityNamespace = validatePluginEntityTableNames({
				pluginName: plugin.meta.name,
				entities,
				artifactNamespace: plugin.meta.artifactNamespace,
				level: resolvedLevel
			})
			if (entities.length && entityNamespace) {
				registerPluginEntityOwnership(entities, {
					pluginName: normalizePluginName(name),
					artifactNamespace: entityNamespace,
					version: plugin.meta.version
				})
				assertCompatiblePluginEntities(getEntitiesFromPlugins(modules), entities)
			}

			// 4) Tag the module and its providers with organization and plugin metadata.
			tagModuleWithPluginScope(mod, scopeKey, normalizePluginName(name), plugin.meta.version)
			modules.push(mod)
			const existing = loaded.findIndex(
				(item) => (item.scopeKey ?? item.organizationId) === scopeKey && item.name === plugin.meta.name
			)
			if (existing >= 0) {
				loaded.splice(existing, 1)
			}
			clearPluginLoadFailure(scopeKey, plugin.meta.name, name)
			const record: LoadedPluginRecord = {
				providerClaims,
				tenantId: scope.tenantId,
				organizationId,
				scopeKey,
				name: plugin.meta.name,
				packageName: name,
				source,
				sourceConfig: resolveLoadedSourceConfig(source, sourceConfig, workspacePath),
				level: resolvedLevel,
				instance: plugin,
				ctx,
				baseDir: pluginBaseDir,
				sdkCompatibilityWarnings
			}
			loaded.push(record)
			const origin = Object.freeze({
				name: normalizePluginName(name),
				version: plugin.meta.version,
				scopeKey,
				runtimePermissions,
				active: () => loaded.includes(record)
			})
			for (const entry of declaredPluginProviders(mod)) {
				const target = resolveStrategyMetadataTarget(entry)
				recordProviderOrigin(entry, origin)
				if (target && target !== Object) recordProviderOrigin(target, origin)
			}
		} catch (error) {
			if (error instanceof PluginStartupTimeoutError) throw error
			const message = appendStageWorkspacePluginError(
				getErrorMessage(error),
				source === 'code' ? stageError : undefined
			)
			const stack = error instanceof Error ? error.stack : undefined
			const code = getPluginLoadFailureCode(error)
			const failure: PluginLoadFailureRecord = {
				tenantId: scope.tenantId,
				organizationId,
				scopeKey,
				pluginName: normalizePluginName(name),
				packageName: normalizePluginName(name),
				...(code ? { code } : {}),
				...(error instanceof PluginProviderPreflightError && preflightIdentity
					? { isolation: preflightIdentity }
					: {}),
				error: message
			}
			if (code !== PLUGIN_SYSTEM_LEVEL_INSTALL_FORBIDDEN_CODE) {
				upsertPluginLoadFailure(failure)
				Logger.error(
					`Failed to load/register plugin ${name} for scope ${getPluginScopeLogLabel(scope)}: ${message}`,
					stack
				)
			} else {
				Logger.warn(`Rejected plugin ${name} for scope ${getPluginScopeLogLabel(scope)}: ${message}`)
			}
			errors.push(failure)
		}
	}

	return {
		tenantId: scope.tenantId,
		organizationId,
		scopeKey,
		modules,
		errors
	}
}

function tagModuleWithPluginScope(mod: DynamicModule, scopeKey: string, pluginName: string, pluginVersion: string) {
	const target = mod.module
	Reflect.defineMetadata(ORGANIZATION_METADATA_KEY, scopeKey, target)
	Reflect.defineMetadata(PLUGIN_METADATA_KEY, pluginName, target)
	Reflect.defineMetadata(PLUGIN_VERSION_METADATA_KEY, pluginVersion, target)
	tagModuleProvidersWithPluginScope(mod, scopeKey, pluginName, pluginVersion)
	// Value providers and class-token factories are discovered through their instance constructor.
	for (const declaration of declaredPluginProviders(mod)) {
		const provider = resolveStrategyMetadataTarget(declaration)
		if (!provider || !Reflect.getMetadata(XPERT_TOOL_PROVIDER_METADATA, provider)) continue
		Reflect.defineMetadata(ORGANIZATION_METADATA_KEY, scopeKey, provider)
		Reflect.defineMetadata(PLUGIN_METADATA_KEY, pluginName, provider)
		Reflect.defineMetadata(PLUGIN_VERSION_METADATA_KEY, pluginVersion, provider)
	}
}

function tagModuleProvidersWithPluginScope(
	plugin: DynamicModule,
	scopeKey: string,
	pluginName: string,
	pluginVersion: string
) {
	const pluginModule = isDynamicModule(plugin) ? plugin.module : plugin
	const { controllers, providers } = reflectDynamicModuleMetadata(pluginModule)
	// register() returns dynamic providers separately from @Module metadata.
	// Both need provenance before Nest's strategy explorer discovers them.
	for (const provider of [...controllers, ...providers, ...(plugin.controllers ?? []), ...(plugin.providers ?? [])]) {
		const target =
			(typeof provider === 'function' && provider) ||
			(isClassProvider(provider) && provider.useClass) ||
			(isFactoryProvider(provider) && provider.useFactory) ||
			(isExistingProvider(provider) && provider.useExisting) ||
			(isValueProvider(provider) && provider.useValue)
		if (typeof target === 'function' || (typeof target === 'object' && target !== null)) {
			Reflect.defineMetadata(ORGANIZATION_METADATA_KEY, scopeKey, target)
			Reflect.defineMetadata(PLUGIN_METADATA_KEY, pluginName, target)
			Reflect.defineMetadata(PLUGIN_VERSION_METADATA_KEY, pluginVersion, target)
		}
	}
}
