import { isDeepStrictEqual } from 'node:util'
import { isPublicPluginRead } from './view-access.schema'
import { hostPermissions } from './view-host-permissions'
import { ForbiddenException, Injectable } from '@nestjs/common'
import { XpertExtensionViewManifest, XpertViewActionDefinition, XpertViewHostContext } from '@xpert-ai/contracts'
import { currentViewAuthorization, viewAccessAllowed, viewPermissionsAllowed } from './view-access.policy'
import {
	RestrictedViewAccess,
	ViewHostDefinitionContract,
	ViewHostResolution,
	ViewHostResolutionOptions
} from './host-definition.interface'
import { ViewOperations } from './view-operations'

@Injectable()
export class ViewExtensionPermissionService {
	assertHostReadable(
		definition: ViewHostDefinitionContract,
		context: XpertViewHostContext,
		resolution: ViewHostResolution,
		options?: ViewHostResolutionOptions
	) {
		return Promise.resolve(definition.canRead(context, resolution, options)).then((readable) => {
			if (readable) {
				return
			}

			throw new ForbiddenException('No permission to access this view host')
		})
	}

	filterVisibleManifests(
		manifests: XpertExtensionViewManifest[],
		context?: XpertViewHostContext,
		restriction?: RestrictedViewAccess
	): XpertExtensionViewManifest[] {
		return manifests
			.filter((manifest) => manifest.visible !== false && viewAccessAllowed(manifest.access))
			.filter(
				(manifest) =>
					this.hasPermissions(manifest.permissions, context) &&
					hostPermissions(context)?.allows?.(manifest.key) !== false
			)
			.flatMap((manifest): XpertExtensionViewManifest[] => {
				if (!restriction)
					return [
						{ ...manifest, actions: this.filterVisibleActions(manifest.actions, context, manifest.key) }
					]
				const { key, title, description, icon, order, hostType, slot, source, view, dataSource, workbench } =
					manifest
				const binding = restriction.views.find((item) => item.slot === slot && item.viewKey === key)
				if (!binding || (binding.plugin && manifest.access?.publicVisitor !== 'allow')) return []
				if (
					binding.plugin &&
					manifest.actions &&
					new Set(manifest.actions.map((action) => action.key)).size !== manifest.actions.length
				)
					return []
				// Do not publish member commands or reuse a member data cache.
				const reads = manifest.actions?.filter(
					(action) =>
						binding.readActions.includes(action.key) &&
						// Re-read declarations can remove an action, never change the authorized document selector.
						(!binding.plugin ||
							(isPublicPluginRead(action) &&
								binding.plugin.actions.has(action.key) &&
								isDeepStrictEqual(binding.plugin.actions.get(action.key), action.access?.resource))) &&
						action.actionType === 'invoke' &&
						action.requiredHostAccess === 'read' &&
						(action.transport ?? 'json') === 'json'
				)
				return [
					{
						key,
						title,
						description,
						icon,
						order,
						hostType,
						slot,
						source: { provider: source.provider },
						// Workbench metadata is presentation-only. Keep it for public tabs while
						// continuing to omit member commands, downloads and mutable actions.
						workbench,
						...(binding.plugin &&
							restriction.authorizedScope?.projectId &&
							restriction.hostState?.publicWorkbenchOnly === true &&
							manifest.fileAccess?.purposes.length === 1 &&
							manifest.fileAccess.purposes[0] === 'preview' && { fileAccess: manifest.fileAccess }),
						view: view.type === 'remote_component' ? { ...view, actions: [] } : view,
						dataSource: {
							mode: 'platform',
							querySchema: dataSource.querySchema,
							cache: { enabled: false }
						},
						actions: this.filterVisibleActions(reads, context, key).map(({ access, ...action }) => action)
					}
				]
			})
	}

	ensureManifestVisible(manifest: XpertExtensionViewManifest, context?: XpertViewHostContext) {
		if (
			manifest.visible === false ||
			hostPermissions(context)?.allows?.(manifest.key) === false ||
			!viewAccessAllowed(manifest.access) ||
			!this.hasPermissions(manifest.permissions, context)
		) {
			throw new ForbiddenException('No permission to access this extension view')
		}
	}

	filterVisibleActions(actions?: XpertViewActionDefinition[], context?: XpertViewHostContext, viewKey?: string) {
		return (
			actions?.filter(
				(action) =>
					viewAccessAllowed(action.access) &&
					this.hasPermissions(action.permissions, context) &&
					this.hasRequiredHostAccess(action, context, viewKey)
			) ?? []
		)
	}

	ensureActionVisible(
		action: XpertViewActionDefinition | undefined,
		context?: XpertViewHostContext,
		viewKey?: string
	) {
		const decision = currentViewAuthorization()
		if (
			!action ||
			(decision &&
				decision.action !== ViewOperations.ExecuteAction &&
				decision.action !== ViewOperations.ExecuteFileAction)
		) {
			throw new ForbiddenException('No permission to access this extension action')
		}

		if (!viewAccessAllowed(action.access) || !this.hasPermissions(action.permissions, context)) {
			throw new ForbiddenException('No permission to access this extension action')
		}

		if (!this.hasRequiredHostAccess(action, context, viewKey)) {
			throw new ForbiddenException('The current host does not allow this extension action')
		}
	}

	private hasRequiredHostAccess(action: XpertViewActionDefinition, context?: XpertViewHostContext, viewKey?: string) {
		const access = hostPermissions(context)
		if (action.requiredHostAccess && !access?.levels.includes(action.requiredHostAccess)) return false
		return !access?.allows || (!!viewKey && access.allows(viewKey, action.key))
	}

	private hasPermissions(permissions?: string[], context?: XpertViewHostContext) {
		return viewPermissionsAllowed(permissions, context)
	}
}
