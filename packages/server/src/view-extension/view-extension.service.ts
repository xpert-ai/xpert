import {
	pluginCallerOwner,
	VIEW_RUNTIME_FACTORY,
	type ViewRuntimeFactory,
	type PluginViewInvocation,
	withPluginCaller
} from '../plugin/plugin-caller'
import { forView, restrictManifest, checkPage } from './view-grants'
import {
	assertRestrictedViewAccess,
	bindHostPermissions,
	hostPermissions,
	restrictedViewContext
} from './view-host-permissions'
import { createHash } from 'node:crypto'
import { t } from 'i18next'
import {
	BadRequestException,
	ForbiddenException,
	Inject,
	Injectable,
	Logger,
	NotFoundException,
	Optional
} from '@nestjs/common'
import { systemPluginName, consistentPluginDeclarations } from './public-plugin-views'
import { ViewExtensionProviderRegistry, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { decodeMultipartFileName } from '@xpert-ai/server-common'
import {
	resolveI18nText,
	WORKBENCH_CONTENT_DRAFT_COMMAND,
	type XpertViewLocalDraftBinding,
	type RuntimeResourceView,
	type XpertExtensionViewManifest,
	XpertRemoteComponentEntry,
	XpertResolvedViewHostContext,
	XpertViewActionRequest,
	XpertViewFileAccessPurpose,
	XpertViewFileAccessRequest,
	XpertViewParameterOptionsQuery,
	XpertViewParameterOptionsResult,
	XpertViewQuery
} from '@xpert-ai/contracts'
import { AuthorizationService } from '../authorization/authorization.service'
import { authorizeViewRequest, currentViewVisitor, type ViewRequest } from './view-access.policy'
import { viewRequestOptions } from './view-request-options'
import { ViewOperations } from './view-operations'
import { RequestContext } from '../core/context'
import { normalizeWorkbenchSlot, readProviderViewManifests } from './workbench-manifest'
import { ViewHostDefinitionRegistry } from './host-definition.registry'
import {
	ViewExtensionFileActionFile,
	ViewHostResolutionOptions,
	type RestrictedViewAccess,
	type ViewHostAccess,
	type ViewGrants
} from './host-definition.interface'
import { ViewExtensionPermissionService } from './view-extension.permission.service'
import { ViewExtensionCacheService } from './view-extension.cache.service'
import { withPluginViewAction } from './view-action-scope'
import { identifyViewRequest } from './view-request-metrics'
import { presentViewActionResult } from './view-action-presentation'
import {
	buildBaseViewHostContext,
	isSupportedRemoteComponentRuntime,
	isManifestActiveForContext,
	normalizeManifest,
	splitPublicViewKey,
	validateQuery
} from './view-extension.utils'

@Injectable()
export class ViewExtensionService {
	private readonly logger = new Logger(ViewExtensionService.name)

	constructor(
		private readonly providerRegistry: ViewExtensionProviderRegistry,
		private readonly hostDefinitionRegistry: ViewHostDefinitionRegistry,
		private readonly permissionService: ViewExtensionPermissionService,
		private readonly cacheService: ViewExtensionCacheService,
		@Optional() private readonly authorization?: AuthorizationService,
		@Optional() @Inject(VIEW_RUNTIME_FACTORY) private readonly runtimes?: ViewRuntimeFactory
	) {}

	async listSlotViews(hostType: string, hostId: string, slot: string, options?: ViewHostResolutionOptions) {
		const host = await this.resolveHost(hostType, hostId, { action: ViewOperations.ListSlot, slot }, options)
		slot = normalizeWorkbenchSlot(hostType, slot)
		const { context, restriction } = host
		this.ensureSlotExists(context, slot)

		// supports() may depend on the current grant even when the host and its features are unchanged.
		const providers = await this.supportedProviders(context, restriction, slot)
		const load = async () => {
			const manifests: XpertExtensionViewManifest[] = []
			for (const { providerKey, provider, grants } of providers) {
				try {
					const declarations = await this.fromProvider(provider, context, () =>
						readProviderViewManifests(provider, context, slot)
					)
					if (restriction) {
						const source = this.providerRegistry.getSource(provider)
						if (
							source.kind === 'plugin' &&
							!consistentPluginDeclarations(declarations, providerKey, source.pluginName)
						)
							continue
					}
					manifests.push(
						...declarations
							.flatMap(
								(manifest) =>
									restrictManifest(normalizeManifest(manifest, providerKey, context, slot), grants) ??
									[]
							)
							.filter((manifest) => isManifestActiveForContext(manifest, context))
							.filter(
								(manifest) =>
									!restriction ||
									restriction.views.some(
										(binding) =>
											binding.slot === slot &&
											binding.viewKey === manifest.key &&
											matchesViewSource(binding, this.providerRegistry.getSource(provider))
									)
							)
					)
				} catch (error) {
					this.logger.warn(
						`Failed to load view manifests for provider '${providerKey}': ${error instanceof Error ? error.message : String(error)}`
					)
				}
			}
			return manifests
		}
		const manifests =
			restriction || providers.some((p) => p.grants.size)
				? await load()
				: await this.cacheService.getOrSetSlotViews(
						context,
						slot,
						60 * 1000,
						load,
						providers.map(({ providerKey }) => providerKey)
					)
		// Cached declarations are not grants: evaluate the current actor on every request.
		return this.permissionService
			.filterVisibleManifests(manifests, context, restriction)
			.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
	}

	/** Return only the fields ChatKit needs to discover iframe Views. */
	async listSlotViewDiscovery(
		hostType: string,
		hostId: string,
		slot: string,
		options?: ViewHostResolutionOptions
	): Promise<Array<Pick<XpertExtensionViewManifest, 'key' | 'view'>>> {
		const manifests = await this.listSlotViews(hostType, hostId, slot, options)
		return manifests.map(({ key, view }) => ({ key, view }))
	}

	/** Preview associations for selectable middleware without activating views or returning executable manifests. */
	async listFeatureViewSummaries(
		hostType: string,
		hostId: string,
		features: string[],
		options?: ViewHostResolutionOptions
	): Promise<RuntimeResourceView[]> {
		if (!features.length) return []
		const context = await this.resolveHostContext(hostType, hostId, undefined, options)
		const manifests: XpertExtensionViewManifest[] = []

		for (const { providerKey, provider, grants } of await this.supportedProviders(context)) {
			try {
				for (const slot of context.slots) {
					for (const manifest of await this.fromProvider(provider, context, () =>
						readProviderViewManifests(provider, context, slot.key)
					)) {
						if (!manifest.activation?.requiredFeatures?.some((feature) => features.includes(feature)))
							continue
						const visible = restrictManifest(
							normalizeManifest(manifest, providerKey, context, slot.key),
							grants
						)
						if (visible) manifests.push(visible)
					}
				}
			} catch (error) {
				this.logger.warn(
					`Failed to load view summaries for provider '${providerKey}': ${error instanceof Error ? error.message : String(error)}`
				)
			}
		}
		const visible = this.permissionService.filterVisibleManifests(manifests, context)
		return [...new Map(visible.map((manifest) => [manifest.key, manifest])).values()].map((manifest) => ({
			key: manifest.key,
			title: resolveI18nText(manifest.title, context.locale) || manifest.key,
			description: resolveI18nText(manifest.description, context.locale) || undefined,
			icon: manifest.icon,
			requiredFeatures: manifest.activation?.requiredFeatures ?? []
		}))
	}

	async getViewData(hostType: string, hostId: string, viewKey: string, query: XpertViewQuery) {
		const host = await this.resolveHost(hostType, hostId, { action: ViewOperations.ReadData, viewKey })
		const { context, restriction } = host
		const resolved = await this.resolveProviderManifest(context, viewKey, restriction)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)
		validateQuery(query, resolved.manifest.dataSource)

		checkPage(resolved.context, query.parameters?.pageKey)
		const cacheEnabled = !resolved.context.appAccess && resolved.manifest.dataSource.cache?.enabled !== false
		const ttlMs = Math.min(resolved.manifest.dataSource.cache?.ttlMs ?? 30 * 1000, 30 * 1000)

		const invoke = () =>
			Promise.resolve(
				this.invokeView(
					resolved,
					ViewOperations.ReadData,
					undefined,
					() =>
						this.runtimes && this.providerRegistry.getSource(resolved.provider).kind === 'plugin'
							? resolved.provider.getViewData(
									resolved.context,
									resolved.manifestKey,
									query,
									this.runtimes.create()
								)
							: resolved.provider.getViewData(resolved.context, resolved.manifestKey, query),
					query
				)
			)
		if (restriction) return restriction.withRead(viewKey, invoke)
		if (!cacheEnabled) return invoke()
		return this.cacheService.getOrSetViewData(context, viewKey, query, ttlMs, invoke)
	}

	/** Reauthorize each draft operation; the returned hash is a storage namespace, not an access token. */
	async getLocalDraftBinding(
		hostType: string,
		hostId: string,
		viewKey: string,
		resourceId: string
	): Promise<XpertViewLocalDraftBinding> {
		const context = await this.resolveHostContext(hostType, hostId, {
			action: ViewOperations.ReadLocalDraftBinding,
			viewKey
		})
		const resolved = await this.resolveProviderManifest(context, viewKey)
		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)
		if (
			!context.tenantId ||
			!context.userId ||
			!resolved.provider.authorizeLocalDraftResource ||
			!resolved.manifest.clientCommands?.some((command) => command.key === WORKBENCH_CONTENT_DRAFT_COMMAND)
		)
			throw new ForbiddenException(t('server-ai:Error.ViewLocalDraftUnavailable'))
		const canonical = await this.invokeView(resolved, ViewOperations.ReadLocalDraftBinding, undefined, () =>
			resolved.provider.authorizeLocalDraftResource!(resolved.context, resolved.manifestKey, resourceId)
		)
		// Plugin output crosses a runtime boundary even when the TypeScript interface declares a string.
		if (typeof canonical !== 'string' || !canonical.trim() || canonical.length > 256)
			throw new BadRequestException(t('server-ai:Error.ViewLocalDraftUnavailable'))
		// Use only resolved scope and the provider's canonical ID; browser input cannot choose another namespace.
		const scopeKey = createHash('sha256')
			.update(
				JSON.stringify([
					'local-draft@1',
					context.tenantId,
					context.organizationId ?? null,
					context.userId,
					hostType,
					hostId,
					viewKey,
					hostPermissions(context)?.scopeKey ?? null,
					canonical
				])
			)
			.digest('hex')
		return { resourceId: canonical, scopeKey, maxBytes: 20 * 1024 * 1024 }
	}

	async getViewManifest(hostType: string, hostId: string, viewKey: string) {
		const host = await this.resolveHost(hostType, hostId, { action: ViewOperations.ReadManifest, viewKey })
		const { context, restriction } = host
		const resolved = await this.resolveProviderManifest(context, viewKey, restriction)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		return {
			...resolved.manifest,
			actions: this.permissionService.filterVisibleActions(resolved.manifest.actions, context, viewKey)
		}
	}

	async getRemoteComponentEntry(
		hostType: string,
		hostId: string,
		viewKey: string
	): Promise<XpertRemoteComponentEntry> {
		const host = await this.resolveHost(hostType, hostId, { action: ViewOperations.ReadEntry, viewKey })
		const { context, restriction } = host
		const resolved = await this.resolveProviderManifest(context, viewKey, restriction)
		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		const view = resolved.manifest.view
		if (view.type !== 'remote_component') {
			throw new BadRequestException(`View '${viewKey}' is not a remote component view`)
		}
		if (!isSupportedRemoteComponentRuntime(view.runtime) || view.protocolVersion !== 1) {
			throw new BadRequestException(`View '${viewKey}' uses an unsupported remote component runtime`)
		}
		if (view.component.isolation !== 'iframe') {
			throw new BadRequestException(`Remote component view '${viewKey}' must use iframe isolation`)
		}
		this.validateRemoteComponentEntryKey(view.component.entry)

		if (!resolved.provider.getRemoteComponentEntry) {
			throw new NotFoundException(`Remote component entry is not supported for view '${viewKey}'`)
		}

		const entry = await Promise.resolve(
			this.invokeView(resolved, ViewOperations.ReadEntry, undefined, () =>
				resolved.provider.getRemoteComponentEntry!(resolved.context, resolved.manifestKey, view.component)
			)
		)

		if (!entry?.html || typeof entry.html !== 'string') {
			throw new BadRequestException(`Remote component entry for view '${viewKey}' is empty`)
		}

		return {
			html: entry.html,
			contentType: entry.contentType ?? 'text/html; charset=utf-8'
		}
	}

	async getViewParameterOptions(
		hostType: string,
		hostId: string,
		viewKey: string,
		parameterKey: string,
		query: XpertViewParameterOptionsQuery
	): Promise<XpertViewParameterOptionsResult> {
		const context = await this.resolveHostContext(hostType, hostId, {
			action: ViewOperations.ReadParameterOptions,
			viewKey,
			parameterKey
		})
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		if (!resolved.manifest.parameters?.some((item) => item.key === parameterKey)) {
			throw new NotFoundException(`Parameter '${parameterKey}' was not found for view '${viewKey}'`)
		}

		checkPage(resolved.context, query.parameters?.pageKey)
		if (!resolved.provider.getViewParameterOptions) {
			return { items: [] }
		}

		return Promise.resolve(
			this.invokeView(resolved, ViewOperations.ReadParameterOptions, undefined, () =>
				resolved.provider.getViewParameterOptions!(resolved.context, resolved.manifestKey, parameterKey, query)
			)
		)
	}

	async executeAction(
		hostType: string,
		hostId: string,
		viewKey: string,
		actionKey: string,
		request: XpertViewActionRequest
	) {
		const { context, restriction } = await this.resolveHost(hostType, hostId, {
			action: ViewOperations.ExecuteAction,
			viewKey,
			actionKey
		})
		if (
			restriction &&
			!restriction.views.some((view) => view.viewKey === viewKey && view.readActions.includes(actionKey))
		)
			throw new ForbiddenException()
		const resolved = await this.resolveProviderManifest(context, viewKey, restriction)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)

		checkPage(resolved.context, request.parameters?.pageKey, actionKey)
		const action = resolved.manifest.actions?.find((item) => item.key === actionKey)
		if (!action) {
			if (restriction) throw new ForbiddenException()
			throw new NotFoundException(`Action '${actionKey}' was not found for view '${viewKey}'`)
		}
		this.permissionService.ensureActionVisible(action, context, viewKey)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		if ((action.transport ?? 'json') !== 'json') {
			throw new BadRequestException(`Action '${actionKey}' does not support JSON transport`)
		}

		if (!resolved.provider.executeViewAction) {
			throw new NotFoundException(`Action '${actionKey}' is not supported for view '${viewKey}'`)
		}

		const invoke = () =>
			Promise.resolve(
				this.invokeView(resolved, ViewOperations.ExecuteAction, actionKey, () =>
					resolved.provider.executeViewAction!(resolved.context, resolved.manifestKey, actionKey, request)
				)
			)
		if (restriction)
			return presentViewActionResult(
				await restriction.withRead(viewKey, invoke, { actionKey, input: request.input })
			)
		const source = this.providerRegistry.getSource(resolved.provider)
		const result =
			source.kind === 'plugin' ? await withPluginViewAction(context, source.pluginName, invoke) : await invoke()

		if (result.refresh) {
			await this.cacheService.invalidateView(context, viewKey)
		}

		return presentViewActionResult(result)
	}

	async executeFileAction(
		hostType: string,
		hostId: string,
		viewKey: string,
		actionKey: string,
		request: XpertViewActionRequest,
		file: ViewExtensionFileActionFile
	) {
		const context = await this.resolveHostContext(hostType, hostId, {
			action: ViewOperations.ExecuteFileAction,
			viewKey,
			actionKey
		})
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)

		checkPage(resolved.context, request.parameters?.pageKey, actionKey)
		const action = resolved.manifest.actions?.find((item) => item.key === actionKey)
		if (!action) {
			throw new NotFoundException(`Action '${actionKey}' was not found for view '${viewKey}'`)
		}
		this.permissionService.ensureActionVisible(action, context, viewKey)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		if ((action.transport ?? 'json') !== 'file') {
			throw new BadRequestException(`Action '${actionKey}' does not support file transport`)
		}

		if (!resolved.provider.executeViewFileAction) {
			throw new NotFoundException(`File action '${actionKey}' is not supported for view '${viewKey}'`)
		}

		const hostDefinition = this.hostDefinitionRegistry.get(hostType)
		// Multer decodes multipart filename bytes as Latin-1. Normalize before either
		// the host or provider derives storage names, titles or document metadata.
		const uploadedFile = {
			...file,
			originalname: file.originalname === undefined ? undefined : decodeMultipartFileName(file.originalname)
		}
		const preparedRequest = hostDefinition?.prepareFileAction
			? await Promise.resolve(hostDefinition.prepareFileAction(context, request, uploadedFile))
			: request

		checkPage(resolved.context, preparedRequest.parameters?.pageKey, actionKey)
		const result = await Promise.resolve(
			this.invokeView(resolved, ViewOperations.ExecuteFileAction, actionKey, () =>
				resolved.provider.executeViewFileAction!(
					resolved.context,
					resolved.manifestKey,
					actionKey,
					preparedRequest,
					uploadedFile
				)
			)
		)

		if (result.refresh) {
			await this.cacheService.invalidateView(context, viewKey)
		}

		return presentViewActionResult(result)
	}

	private async resolveFileHost(
		hostType: string,
		hostId: string,
		viewKey: string,
		options?: ViewHostResolutionOptions
	) {
		const visitor = currentViewVisitor()
		const host = await this.resolveHost(
			hostType,
			hostId,
			visitor ? { action: ViewOperations.ReadPreview, viewKey } : undefined,
			options
		)
		if (visitor) {
			if (
				!host.restriction?.authorizedScope?.projectId ||
				host.restriction.hostState?.publicWorkbenchOnly !== true
			)
				throw new ForbiddenException()
		} else if (host.restriction) throw new ForbiddenException()
		return { context: host.context as XpertResolvedViewHostContext, restriction: host.restriction }
	}

	async resolveViewFileAccessContext(
		hostType: string,
		hostId: string,
		viewKey: string,
		options?: ViewHostResolutionOptions
	) {
		const { context, restriction } = await this.resolveFileHost(hostType, hostId, viewKey, options)
		const resolved = await this.resolveProviderManifest(context, viewKey, restriction)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		if (!resolved.manifest.fileAccess?.purposes.length) {
			throw new NotFoundException(`File access is not available for view '${viewKey}'`)
		}

		return {
			context,
			manifest: resolved.manifest
		}
	}

	async resolveViewFileResource(
		hostType: string,
		hostId: string,
		viewKey: string,
		request: XpertViewFileAccessRequest,
		options?: ViewHostResolutionOptions
	) {
		const { context, restriction } = await this.resolveFileHost(hostType, hostId, viewKey, options)
		const resolved = await this.resolveProviderManifest(context, viewKey, restriction)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		if (restriction && (request.purpose !== 'preview' || !request.targetId)) throw new ForbiddenException()
		this.ensureFileAccessPurpose(resolved.manifest.fileAccess?.purposes, request.purpose, viewKey)
		if (!resolved.provider.resolveViewFile) {
			throw new NotFoundException(`File access is not supported for view '${viewKey}'`)
		}

		const invoke = async () =>
			this.invokeView(resolved, 'file', undefined, () =>
				resolved.provider.resolveViewFile!(resolved.context, resolved.manifestKey, request)
			)
		const resource = restriction ? await restriction.withRead(viewKey, invoke) : await invoke()
		if (!resource?.reference || !resource.fileName?.trim() || !resource.mimeType?.trim()) {
			throw new BadRequestException(`View '${viewKey}' returned an invalid file resource`)
		}

		if (restriction && resource.mimeType.trim().toLowerCase() !== 'application/pdf') throw new ForbiddenException()
		return { context, manifest: resolved.manifest, resource }
	}

	private ensureFileAccessPurpose(
		purposes: XpertViewFileAccessPurpose[] | undefined,
		purpose: XpertViewFileAccessPurpose,
		viewKey: string
	) {
		if (!purposes?.includes(purpose)) {
			throw new NotFoundException(`File access purpose '${purpose}' is not available for view '${viewKey}'`)
		}
	}

	private invokeView<T>(
		resolved: {
			provider: IXpertViewExtensionProvider
			context: XpertResolvedViewHostContext
			manifestKey: string
			manifest: XpertExtensionViewManifest
			isDraft: boolean
			restricted: boolean
		},
		operation: PluginViewInvocation['operation'],
		actionKey: string | undefined,
		run: () => T,
		query?: XpertViewQuery
	) {
		const { provider, context, manifestKey, manifest, isDraft, restricted } = resolved
		return this.fromProvider(provider, context, run, {
			context,
			key: manifestKey,
			operation,
			actionKey,
			queryOperation: typeof query?.parameters?.operation === 'string' ? query.parameters.operation : undefined,
			screen: typeof query?.parameters?.screen === 'string' ? query.parameters.screen : undefined,
			features: manifest.activation?.requiredFeatures ?? [],
			...(restricted &&
				!isDraft &&
				context.hostState?.publicWorkbenchOnly === true &&
				(operation === 'file' || operation === ViewOperations.ReadData) &&
				manifest.fileAccess?.purposes?.includes('preview') && { previewViewKey: manifest.key }),
			isDraft,
			restricted
		})
	}

	private readonly drafts = new WeakSet<XpertResolvedViewHostContext>()

	private fromProvider<T>(
		provider: IXpertViewExtensionProvider,
		context: XpertResolvedViewHostContext,
		run: () => T,
		view?: PluginViewInvocation
	): T {
		const source = this.providerRegistry.getSource(provider)
		const owner = pluginCallerOwner(provider, source)
		// Supports, manifest resolution and data callbacks share a context. A provider must
		// never be able to change the identity that the host signs on the next callback.
		if (source.kind === 'plugin' && !Object.isFrozen(context)) {
			// A host may reuse its feature list or grants between requests. Freeze only this
			// request's permission DTOs, leaving the host's own objects and snapshot intact.
			for (const key of [
				'capabilities',
				'permissions',
				'runtimeScope',
				'application',
				'appAccess',
				'slots'
			] as const) {
				if (context[key]) Object.defineProperty(context, key, { value: frozenCopy(context[key]) })
			}
			Object.freeze(context)
		}
		const appName = context.appAccess?.appName
		if (source.kind === 'plugin' && appName) {
			if (
				context.application &&
				(context.application.pluginName !== source.pluginName || context.application.appName !== appName)
			)
				throw new ForbiddenException('APP_VIEW_FORBIDDEN')
			return withPluginCaller(source, context, run, { pluginName: source.pluginName, appName }, owner, view)
		}
		return withPluginCaller(source, context, run, context.application, owner, view)
	}

	private async providerGrants(
		context: XpertResolvedViewHostContext,
		providerKey: string,
		provider: IXpertViewExtensionProvider
	): Promise<ViewGrants> {
		const resolve = hostPermissions(context)?.resolveViewGrants
		if (!resolve) return new Map()
		const source = this.providerRegistry.getSource(provider)
		return source.kind === 'plugin' ? resolve(source.pluginName, providerKey) : new Map()
	}

	private async supportedProviders(
		context: XpertResolvedViewHostContext,
		restriction?: RestrictedViewAccess,
		slot?: string
	) {
		const entries = this.providerRegistry.listEntries(context.organizationId)
		const supported: Array<(typeof entries)[number] & { grants: ViewGrants }> = []
		for (const entry of entries) {
			if (
				restriction &&
				!restriction.views.some(
					(view) =>
						view.slot === slot &&
						splitPublicViewKey(view.viewKey).providerKey === entry.providerKey &&
						matchesViewSource(view, this.providerRegistry.getSource(entry.provider))
				)
			)
				continue
			try {
				const grants = await this.providerGrants(context, entry.providerKey, entry.provider)
				if (await this.fromProvider(entry.provider, context, () => entry.provider.supports(context)))
					supported.push({ ...entry, grants })
			} catch (error) {
				this.logger.warn(
					`Failed to check view provider '${entry.providerKey}': ${error instanceof Error ? error.message : String(error)}`
				)
			}
		}
		return supported
	}

	private async resolveProviderManifest(
		context: XpertResolvedViewHostContext,
		publicViewKey: string,
		restriction?: RestrictedViewAccess
	) {
		const binding = restriction?.views.find(
			(view) => view.viewKey === publicViewKey && context.slots.some((slot) => slot.key === view.slot)
		)
		if (restriction && !binding) throw new ForbiddenException()
		const { providerKey, manifestKey } = splitPublicViewKey(publicViewKey)
		let provider = null
		try {
			provider = this.providerRegistry.get(providerKey, context.organizationId ?? undefined)
		} catch {
			throw new NotFoundException(`View provider '${providerKey}' was not found`)
		}

		// A plugin registered under a built-in key must not inherit that provider's read grant.
		if (binding && !matchesViewSource(binding, this.providerRegistry.getSource(provider)))
			throw new ForbiddenException()
		const grants = await this.providerGrants(context, providerKey, provider)
		const isDraft = this.drafts.has(context)
		context = forView(context, grants, publicViewKey)
		if (!(await this.fromProvider(provider, context, () => provider.supports(context)))) {
			throw new NotFoundException(`View provider '${providerKey}' does not support this host`)
		}

		for (const slot of context.slots) {
			if (binding && binding.slot !== slot.key) continue
			const manifests = await this.fromProvider(provider, context, () =>
				readProviderViewManifests(provider, context, slot.key)
			)
			if (binding?.plugin && !consistentPluginDeclarations(manifests, providerKey, binding.plugin.systemPlugin))
				throw new ForbiddenException()
			for (const manifest of manifests) {
				if (manifest.key !== manifestKey) {
					continue
				}

				const normalized = restrictManifest(normalizeManifest(manifest, providerKey, context, slot.key), grants)
				if (!normalized) throw new ForbiddenException()
				if (!isManifestActiveForContext(normalized, context, 'open')) {
					throw new NotFoundException(`View '${publicViewKey}' was not found`)
				}

				const visible = restriction
					? this.permissionService.filterVisibleManifests([normalized], context, restriction)[0]
					: normalized
				if (!visible) throw new ForbiddenException()
				return { context, provider, manifestKey, manifest: visible, isDraft, restricted: !!restriction }
			}
		}

		throw new NotFoundException(`View '${publicViewKey}' was not found`)
	}

	// Draft bindings, file sessions and other provider operations require the standard path.
	private async resolveHostContext(
		hostType: string,
		hostId: string,
		request: ViewRequest | undefined,
		options?: ViewHostResolutionOptions
	) {
		const host = await this.resolveHost(hostType, hostId, request, options)
		if (host.restriction) throw new ForbiddenException()
		return host.context
	}

	private async resolveHost(
		hostType: string,
		hostId: string,
		request: ViewRequest | undefined,
		options?: ViewHostResolutionOptions
	) {
		const grant = await authorizeViewRequest(hostType, hostId, request, this.authorization)
		const definition = this.hostDefinitionRegistry.get(hostType)
		if (grant && !definition?.resolveViewAccess) throw new ForbiddenException()
		if (!definition) {
			throw new NotFoundException(`Unknown view host '${hostType}'`)
		}

		const baseContext = buildBaseViewHostContext(hostType, hostId)
		// Only an interactive editor can open the settings provider on an unpublished target.
		// All data, entry and action paths still pass through the host's draft author check.
		const draftSettings =
			hostType === 'agent' &&
			request &&
			'viewKey' in request &&
			request.viewKey === 'platform.assistant-settings__settings' &&
			!grant &&
			!RequestContext.currentApiPrincipal()
		const resolutionOptions = viewRequestOptions(draftSettings ? { ...options, isDraft: true } : options)
		const access: ViewHostAccess = definition.resolveViewAccess
			? await definition.resolveViewAccess(baseContext, grant, resolutionOptions)
			: { mode: 'standard' }
		if (access?.mode === 'restricted') {
			assertRestrictedViewAccess(access, grant, resolutionOptions)
			return {
				restriction: access,
				context: bindHostPermissions(
					{
						...baseContext,
						appAccess: undefined,
						...restrictedViewContext(access),
						permissions: grant ? [grant.permission] : baseContext.permissions,
						slots: definition.slots.filter((slot) => access.views.some((view) => view.slot === slot.key))
					},
					{ levels: ['read'] }
				)
			}
		}
		if (access?.mode !== 'standard') throw new ForbiddenException()
		const resolution = await Promise.resolve(definition.resolve(hostId, resolutionOptions))

		if (!resolution) {
			throw new NotFoundException(`View host '${hostType}:${hostId}' was not found`)
		}

		try {
			await this.permissionService.assertHostReadable(definition, baseContext, resolution, resolutionOptions)
		} catch (error) {
			// Keep an inaccessible settings view indistinguishable from an undiscovered one.
			if (draftSettings && error instanceof ForbiddenException) throw new NotFoundException()
			throw error
		}

		const contextExtension = isRecord(resolution.context) ? resolution.context : {}

		const context: XpertResolvedViewHostContext = {
			...contextExtension,
			...baseContext,
			appAccess: undefined,
			workspaceId: resolution.workspaceId ?? null,
			hostSnapshot: resolution.hostSnapshot,
			slots: definition.slots
				.filter((slot) => !access.allowedSlots || access.allowedSlots.includes(slot.key))
				.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
		}
		if (resolutionOptions?.isDraft) this.drafts.add(context)
		const permissions = await resolution.permissions?.(context)
		if (permissions) bindHostPermissions(context, permissions)
		return { context, restriction: undefined }
	}

	private ensureSlotExists(context: XpertResolvedViewHostContext, slot: string) {
		if (!context.slots.some((item) => item.key === slot)) {
			throw new NotFoundException(`Slot '${slot}' is not available for host '${context.hostType}'`)
		}
	}

	private validateRemoteComponentEntryKey(entry: string) {
		const normalized = entry?.trim()
		if (!normalized) {
			throw new BadRequestException('Remote component entry is required')
		}
		if (
			normalized.startsWith('/') ||
			normalized.startsWith('//') ||
			normalized.includes('\\') ||
			normalized.split('/').includes('..') ||
			!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(normalized) ||
			/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(normalized)
		) {
			throw new BadRequestException(`Invalid remote component entry '${entry}'`)
		}
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/** Trust the registration made by the loader, never a provider's own manifest. */
function matchesViewSource(
	binding: RestrictedViewAccess['views'][number],
	source: ReturnType<ViewExtensionProviderRegistry['getSource']>
) {
	if (!binding.plugin) return source.kind === 'builtin'
	return !!binding.plugin.systemPlugin && systemPluginName(source) === binding.plugin.systemPlugin
}

function frozenCopy<T>(value: T): T {
	const copy = structuredClone(value)
	function freeze(item: unknown) {
		if (!item || typeof item !== 'object' || Object.isFrozen(item)) return
		Object.freeze(item)
		for (const child of Object.values(item)) freeze(child)
	}
	freeze(copy)
	return copy
}
