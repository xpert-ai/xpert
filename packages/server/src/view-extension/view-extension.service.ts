import { createHash } from 'node:crypto'
import { t } from 'i18next'
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { ViewExtensionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { decodeMultipartFileName } from '@xpert-ai/server-common'
import {
	resolveI18nText,
	WORKBENCH_CONTENT_DRAFT_COMMAND,
	type XpertViewLocalDraftBinding,
	type RuntimeResourceView,
	XpertExtensionViewManifest,
	XpertRemoteComponentEntry,
	XpertResolvedViewHostContext,
	XpertViewActionRequest,
	XpertViewFileAccessPurpose,
	XpertViewFileAccessRequest,
	XpertViewParameterOptionsQuery,
	XpertViewParameterOptionsResult,
	XpertViewQuery,
	SecretTokenBindingType
} from '@xpert-ai/contracts'
import { authorizeViewHost } from './view-access.policy'
import { RequestContext } from '../core/context'
import { normalizeWorkbenchSlot, readProviderViewManifests } from './workbench-manifest'
import { ViewHostDefinitionRegistry } from './host-definition.registry'
import { ViewExtensionFileActionFile, ViewHostResolutionOptions } from './host-definition.interface'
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
		private readonly cacheService: ViewExtensionCacheService
	) {}

	async listSlotViews(hostType: string, hostId: string, slot: string, options?: ViewHostResolutionOptions) {
		slot = normalizeWorkbenchSlot(hostType, slot)
		const context = await this.resolveHostContext(hostType, hostId, options)
		this.ensureSlotExists(context, slot)

		// supports() may depend on the current grant even when the host and its features are unchanged.
		const providers = await this.supportedProviders(context)
		const manifests = await this.cacheService.getOrSetSlotViews(
			context,
			slot,
			60 * 1000,
			async () => {
				const manifests: XpertExtensionViewManifest[] = []
				for (const { providerKey, provider } of providers) {
					try {
						const declarations = await readProviderViewManifests(provider, context, slot)
						manifests.push(
							...declarations
								.map((manifest) => normalizeManifest(manifest, providerKey, context, slot))
								.filter((manifest) => isManifestActiveForContext(manifest, context))
						)
					} catch (error) {
						this.logger.warn(
							`Failed to load view manifests for provider '${providerKey}': ${error instanceof Error ? error.message : String(error)}`
						)
					}
				}
				return manifests
			},
			providers.map(({ providerKey }) => providerKey)
		)
		// Cached declarations are not grants: evaluate the current actor on every request.
		return this.permissionService
			.filterVisibleManifests(manifests, context)
			.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
	}

	/** Preview associations for selectable middleware without activating views or returning executable manifests. */
	async listFeatureViewSummaries(
		hostType: string,
		hostId: string,
		features: string[],
		options?: ViewHostResolutionOptions
	): Promise<RuntimeResourceView[]> {
		if (!features.length) return []
		const context = await this.resolveHostContext(hostType, hostId, options)
		const manifests: XpertExtensionViewManifest[] = []
		for (const { providerKey, provider } of await this.supportedProviders(context)) {
			try {
				for (const slot of context.slots) {
					for (const manifest of await readProviderViewManifests(provider, context, slot.key)) {
						if (!manifest.activation?.requiredFeatures?.some((feature) => features.includes(feature)))
							continue
						manifests.push(normalizeManifest(manifest, providerKey, context, slot.key))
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
		const context = await this.resolveHostContext(hostType, hostId)
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)
		validateQuery(query, resolved.manifest.dataSource)

		const cacheEnabled = resolved.manifest.dataSource.cache?.enabled !== false
		const ttlMs = Math.min(resolved.manifest.dataSource.cache?.ttlMs ?? 30 * 1000, 30 * 1000)

		if (!cacheEnabled) {
			return resolved.provider.getViewData(context, resolved.manifestKey, query)
		}

		return this.cacheService.getOrSetViewData(context, viewKey, query, ttlMs, () =>
			Promise.resolve(resolved.provider.getViewData(context, resolved.manifestKey, query))
		)
	}

	/** Reauthorize each draft operation; the returned hash is a storage namespace, not an access token. */
	async getLocalDraftBinding(
		hostType: string,
		hostId: string,
		viewKey: string,
		resourceId: string
	): Promise<XpertViewLocalDraftBinding> {
		const context = await this.resolveHostContext(hostType, hostId)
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
		const canonical = await resolved.provider.authorizeLocalDraftResource(context, resolved.manifestKey, resourceId)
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
					context.runtimeScope?.projectId ?? null,
					canonical
				])
			)
			.digest('hex')
		return { resourceId: canonical, scopeKey, maxBytes: 20 * 1024 * 1024 }
	}

	async getViewManifest(hostType: string, hostId: string, viewKey: string) {
		const context = await this.resolveHostContext(hostType, hostId)
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		return {
			...resolved.manifest,
			actions: this.permissionService.filterVisibleActions(resolved.manifest.actions, context)
		}
	}

	async getRemoteComponentEntry(
		hostType: string,
		hostId: string,
		viewKey: string
	): Promise<XpertRemoteComponentEntry> {
		const context = await this.resolveHostContext(hostType, hostId)
		const resolved = await this.resolveProviderManifest(context, viewKey)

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
			resolved.provider.getRemoteComponentEntry(context, resolved.manifestKey, view.component)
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
		const context = await this.resolveHostContext(hostType, hostId)
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		if (!resolved.manifest.parameters?.some((item) => item.key === parameterKey)) {
			throw new NotFoundException(`Parameter '${parameterKey}' was not found for view '${viewKey}'`)
		}

		if (!resolved.provider.getViewParameterOptions) {
			return { items: [] }
		}

		return Promise.resolve(
			resolved.provider.getViewParameterOptions(context, resolved.manifestKey, parameterKey, query)
		)
	}

	async executeAction(
		hostType: string,
		hostId: string,
		viewKey: string,
		actionKey: string,
		request: XpertViewActionRequest
	) {
		const context = await this.resolveHostContext(hostType, hostId)
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)

		const action = resolved.manifest.actions?.find((item) => item.key === actionKey)
		if (!action) {
			throw new NotFoundException(`Action '${actionKey}' was not found for view '${viewKey}'`)
		}
		this.permissionService.ensureActionVisible(action, context)
		identifyViewRequest(RequestContext.currentRequest(), context, resolved.manifest)

		if ((action.transport ?? 'json') !== 'json') {
			throw new BadRequestException(`Action '${actionKey}' does not support JSON transport`)
		}

		if (!resolved.provider.executeViewAction) {
			throw new NotFoundException(`Action '${actionKey}' is not supported for view '${viewKey}'`)
		}

		const invoke = () =>
			Promise.resolve(resolved.provider.executeViewAction(context, resolved.manifestKey, actionKey, request))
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
		const context = await this.resolveHostContext(hostType, hostId)
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)

		const action = resolved.manifest.actions?.find((item) => item.key === actionKey)
		if (!action) {
			throw new NotFoundException(`Action '${actionKey}' was not found for view '${viewKey}'`)
		}
		this.permissionService.ensureActionVisible(action, context)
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

		const result = await Promise.resolve(
			resolved.provider.executeViewFileAction(
				context,
				resolved.manifestKey,
				actionKey,
				preparedRequest,
				uploadedFile
			)
		)

		if (result.refresh) {
			await this.cacheService.invalidateView(context, viewKey)
		}

		return presentViewActionResult(result)
	}

	async resolveViewFileAccessContext(
		hostType: string,
		hostId: string,
		viewKey: string,
		options?: ViewHostResolutionOptions
	) {
		const context = await this.resolveHostContext(hostType, hostId, options)
		const resolved = await this.resolveProviderManifest(context, viewKey)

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
		const context = await this.resolveHostContext(hostType, hostId, options)
		const resolved = await this.resolveProviderManifest(context, viewKey)

		this.permissionService.ensureManifestVisible(resolved.manifest, context)
		this.ensureFileAccessPurpose(resolved.manifest.fileAccess?.purposes, request.purpose, viewKey)
		if (!resolved.provider.resolveViewFile) {
			throw new NotFoundException(`File access is not supported for view '${viewKey}'`)
		}

		const resource = await Promise.resolve(
			resolved.provider.resolveViewFile(context, resolved.manifestKey, request)
		)
		if (!resource?.reference || !resource.fileName?.trim() || !resource.mimeType?.trim()) {
			throw new BadRequestException(`View '${viewKey}' returned an invalid file resource`)
		}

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

	private async supportedProviders(context: XpertResolvedViewHostContext) {
		const entries = this.providerRegistry.listEntries(context.organizationId)
		const supported: typeof entries = []
		for (const entry of entries) {
			try {
				if (await entry.provider.supports(context)) supported.push(entry)
			} catch (error) {
				this.logger.warn(
					`Failed to check view provider '${entry.providerKey}': ${error instanceof Error ? error.message : String(error)}`
				)
			}
		}
		return supported
	}

	private async resolveProviderManifest(context: XpertResolvedViewHostContext, publicViewKey: string) {
		const { providerKey, manifestKey } = splitPublicViewKey(publicViewKey)
		let provider = null
		try {
			provider = this.providerRegistry.get(providerKey, context.organizationId ?? undefined)
		} catch {
			throw new NotFoundException(`View provider '${providerKey}' was not found`)
		}

		if (!(await provider.supports(context))) {
			throw new NotFoundException(`View provider '${providerKey}' does not support this host`)
		}

		for (const slot of context.slots) {
			const manifests = await readProviderViewManifests(provider, context, slot.key)
			for (const manifest of manifests) {
				if (manifest.key !== manifestKey) {
					continue
				}

				const normalized = normalizeManifest(manifest, providerKey, context, slot.key)
				if (!isManifestActiveForContext(normalized, context, 'open')) {
					throw new NotFoundException(`View '${publicViewKey}' was not found`)
				}

				return {
					provider,
					manifestKey,
					manifest: normalized
				}
			}
		}

		throw new NotFoundException(`View '${publicViewKey}' was not found`)
	}

	private async resolveHostContext(hostType: string, hostId: string, options?: ViewHostResolutionOptions) {
		this.assertEnterpriseXpertViewHost(hostType, hostId)
		const definition = this.hostDefinitionRegistry.get(hostType)
		if (!definition) {
			throw new NotFoundException(`Unknown view host '${hostType}'`)
		}

		const baseContext = buildBaseViewHostContext(hostType, hostId)
		const runtimeOptions = this.getRuntimeResolutionOptions()
		const resolutionOptions = options || runtimeOptions ? { ...runtimeOptions, ...options } : undefined
		const actorAccess = authorizeViewHost(hostType, hostId, resolutionOptions)
		const resolution = await Promise.resolve(definition.resolve(hostId, resolutionOptions))

		if (!resolution) {
			throw new NotFoundException(`View host '${hostType}:${hostId}' was not found`)
		}

		await this.permissionService.assertHostReadable(definition, baseContext, resolution, resolutionOptions)

		const contextExtension = isRecord(resolution.context) ? resolution.context : {}

		return {
			...contextExtension,
			...baseContext,
			workspaceId: resolution.workspaceId ?? null,
			hostSnapshot: resolution.hostSnapshot,
			slots: definition.slots
				.filter((slot) => !actorAccess.allowedSlots || actorAccess.allowedSlots.includes(slot.key))
				.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
		}
	}

	private getRuntimeResolutionOptions(): ViewHostResolutionOptions | undefined {
		const request = RequestContext.currentRequest()
		const projectId = getSingleHeader(request?.headers?.['x-xpert-view-project-id'])
		const conversationId = getSingleHeader(request?.headers?.['x-xpert-view-conversation-id'])
		if (!projectId && !conversationId) return undefined
		return { runtimeScope: { projectId, conversationId } }
	}

	private assertEnterpriseXpertViewHost(hostType: string, hostId: string) {
		const principal = RequestContext.currentApiPrincipal()
		if (principal?.clientSecretBindingType !== SecretTokenBindingType.ENTERPRISE_XPERT) {
			return
		}
		if (
			hostType !== 'agent' ||
			principal.resourceScope?.kind !== 'assistant' ||
			principal.resourceScope.xpertId.trim() !== hostId
		) {
			throw new ForbiddenException()
		}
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

function getSingleHeader(value: string | string[] | undefined): string | null {
	const first = Array.isArray(value) ? value[0] : value
	return typeof first === 'string' && first.trim() ? first.trim() : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
