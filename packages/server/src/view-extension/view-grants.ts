import { ForbiddenException } from '@nestjs/common'
import type { XpertResolvedViewHostContext, XpertExtensionViewManifest } from '@xpert-ai/contracts'
import type { ViewGrants } from './host-definition.interface'
import { bindHostPermissions, hostPermissions } from './view-host-permissions'

/** Project only the selected View. Preserve the host-owned account policy across the context copy. */
export function forView(context: XpertResolvedViewHostContext, grants: ViewGrants, key: string) {
	const appAccess = grants.get(key)
	if (appAccess === null) throw new ForbiddenException('APP_VIEW_FORBIDDEN')
	if (!appAccess) return context
	const scoped = { ...context, appAccess }
	const permissions = hostPermissions(context)
	return permissions ? bindHostPermissions(scoped, permissions) : scoped
}

export function restrictManifest(manifest: XpertExtensionViewManifest, grants: ViewGrants) {
	const access = grants.get(manifest.key)
	if (access === undefined) return manifest
	if (!access) return null
	const actions = manifest.actions?.filter((action) =>
		access.pages.some((page) =>
			page.actions.some((grant) => grant.actionKey === action.key && grant.operations.length)
		)
	)
	const purposes = manifest.fileAccess?.purposes.filter((purpose) =>
		access.pages.some((page) => page.filePurposes?.includes(purpose))
	)
	return { ...manifest, actions, fileAccess: purposes?.length ? { ...manifest.fileAccess, purposes } : undefined }
}

export function checkPage(context: XpertResolvedViewHostContext, pageKey: unknown, actionKey?: string) {
	const access = context.appAccess
	if (!access) return
	const page = access.pages.find(
		(p) => p.pageKey === (pageKey === undefined && !actionKey ? access.landingPage : pageKey)
	)
	if (!page || (actionKey && !page.actions.some((grant) => grant.actionKey === actionKey && grant.operations.length)))
		throw new ForbiddenException('APP_PAGE_FORBIDDEN')
}
