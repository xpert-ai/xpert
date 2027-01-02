import { Injectable, Logger } from '@nestjs/common'
import {
	type XpertExtensionViewManifest,
	type XpertResolvedViewHostContext,
	type XpertViewActionDefinition,
	type XpertViewHostContext
} from '@xpert-ai/contracts'
import {
	GLOBAL_ORGANIZATION_SCOPE,
	SYSTEM_GLOBAL_SCOPE,
	ViewExtensionProviderRegistry,
	getDefaultTenantId,
	getTenantGlobalScopeKey,
	type StrategySource
} from '@xpert-ai/plugin-sdk'
import type { RestrictedViewPresentation } from './host-definition.interface'
import { restrictedViewContext } from './view-host-permissions'
import { ViewHostDefinitionRegistry } from './host-definition.registry'
import { isPublicPluginRead } from './view-access.schema'
import { isManifestActiveForContext, normalizeManifest } from './view-extension.utils'
import { readProviderViewManifests } from './workbench-manifest'

// The loader supplies the identity. A colon is reserved for policy key components.
export function systemPluginName(source: StrategySource, tenantId?: string | null) {
	if (source.kind !== 'plugin') return
	const name = source.pluginName
	if (!name || /[:\s]/.test(name)) return
	if (source.scopeKey === SYSTEM_GLOBAL_SCOPE) return name
	if (!tenantId) return
	const tenantScope = getTenantGlobalScopeKey(tenantId)
	const defaultTenantScope = getDefaultTenantId() === tenantId ? GLOBAL_ORGANIZATION_SCOPE : undefined
	return source.scopeKey === tenantScope || source.scopeKey === defaultTenantScope ? name : undefined
}

export type PublicPluginView = {
	readonly slot: string
	readonly viewKey: string
	readonly systemPlugin: string
	readonly actions: ReadonlyMap<string, NonNullable<XpertViewActionDefinition['access']>['resource']>
}

// A manifest may omit the package name, but it cannot override its registered origin.
export function consistentPluginDeclarations(
	declarations: XpertExtensionViewManifest[],
	providerKey: string,
	systemPlugin: string
) {
	return (
		new Set(declarations.map((item) => item.key)).size === declarations.length &&
		declarations.every(
			(item) =>
				item.source?.provider === providerKey &&
				(item.source.plugin === undefined || item.source.plugin === systemPlugin)
		)
	)
}

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/

/** Reads declarations only. It never resolves a member host or calls a data or action handler. */
@Injectable()
export class PublicPluginViews {
	private readonly logger = new Logger(PublicPluginViews.name)

	constructor(
		private readonly providers: ViewExtensionProviderRegistry,
		private readonly hosts: ViewHostDefinitionRegistry
	) {}

	async list(
		base: XpertViewHostContext,
		slot: string,
		permission: string,
		requestedView?: string,
		presentation?: RestrictedViewPresentation
	): Promise<PublicPluginView[]> {
		if (!base.organizationId) return []
		const definition = this.hosts.get(base.hostType)?.slots.find((item) => item.key === slot)
		if (!definition) return []
		const views: PublicPluginView[] = []
		const permitted = (permissions?: string[]) =>
			permissions === undefined ||
			(Array.isArray(permissions) && permissions.every((value) => value === permission))
		for (const { providerKey, provider } of this.providers.listEntries(base.organizationId)) {
			if (requestedView && !requestedView.startsWith(providerKey + '__')) continue
			const systemPlugin = systemPluginName(this.providers.getSource(provider), base.tenantId)
			if (!systemPlugin) continue
			const context: XpertResolvedViewHostContext = {
				hostId: base.hostId,
				hostType: base.hostType,
				tenantId: base.tenantId,
				organizationId: base.organizationId,
				userId: base.userId,
				locale: base.locale,
				permissions: [permission],
				slots: [definition],
				...restrictedViewContext(presentation)
			}
			try {
				if (!(await provider.supports(context))) continue
				const declarations = await readProviderViewManifests(provider, context, slot)
				if (!consistentPluginDeclarations(declarations, providerKey, systemPlugin)) continue
				const candidates = declarations.map((item) => normalizeManifest(item, providerKey, context, slot))
				for (const manifest of candidates) {
					if (
						(requestedView && manifest.key !== requestedView) ||
						!identifier.test(manifest.key) ||
						manifest.access?.publicVisitor !== 'allow' ||
						manifest.visible === false ||
						!permitted(manifest.permissions) ||
						!isManifestActiveForContext(manifest, context, 'open')
					)
						continue
					const actions = manifest.actions ?? []
					if (new Set(actions.map((action) => action.key)).size !== actions.length) continue
					views.push({
						slot,
						viewKey: manifest.key,
						systemPlugin,
						actions: new Map(
							actions
								.filter((action) => isPublicPluginRead(action) && permitted(action.permissions))
								.map((action) => [action.key, action.access?.resource])
						)
					})
				}
			} catch {
				this.logger.warn(`Ignoring invalid public View declarations from '${providerKey}'`)
			}
		}
		return views
	}
}
