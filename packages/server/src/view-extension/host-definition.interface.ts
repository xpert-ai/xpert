import type { PublicPluginView } from './public-plugin-views'
import type { AuthorizationDecision } from '../authorization/model'
import {
	XpertExtensionViewManifest,
	XpertResolvedViewHostContext,
	XpertResolvedViewAccess,
	XpertViewActionRequest,
	XpertViewHostContext,
	XpertViewHostState,
	XpertViewHostAccessLevel,
	XpertViewRuntimeScopeInput,
	XpertViewSlot
} from '@xpert-ai/contracts'

export interface ViewExtensionFileActionFile {
	originalname?: string
	mimetype?: string
	size?: number
	buffer: Buffer
}

export interface ViewHostResolution {
	/** Evaluated only after canRead. Never copied into the provider context or a cache entry. */
	readonly permissions?: (context: XpertResolvedViewHostContext) => Promise<ViewHostPermissions | undefined>
	workspaceId?: string | null
	hostSnapshot?: unknown
	context?: Record<string, unknown>
}

export interface ViewHostResolutionOptions {
	isDraft?: boolean
	runtimeScope?: XpertViewRuntimeScopeInput
}

export type ViewAuthorization = Extract<AuthorizationDecision, { allowed: true }>

/** The host limits grants and binds the resource scope. The platform resolves and invokes the provider. */
export interface RestrictedViewAccess {
	mode: 'restricted'
	/** Display state selected by the authorized host. Never used as proof of access. */
	readonly hostState?: XpertViewHostState
	views: readonly {
		readonly slot: string
		readonly viewKey: string
		readonly readActions: readonly string[]
		/** No plugin inherits a built-in grant. A plugin grant is pinned to its system installation. */
		readonly plugin?: Pick<PublicPluginView, 'systemPlugin' | 'actions'>
	}[]
	withRead<T>(
		viewKey: string,
		invoke: () => Promise<T>,
		operation?: { readonly actionKey: string; readonly input: XpertViewActionRequest['input'] }
	): Promise<T>
}

export type ViewHostAccess =
	| { mode: 'denied' }
	| { mode: 'standard'; allowedSlots?: readonly string[] }
	| RestrictedViewAccess

/** Public View keys mapped to effective access. Null denies access, an absent key leaves the host policy unchanged. */
export type ViewGrants = ReadonlyMap<string, XpertResolvedViewAccess | null>

export interface ViewHostPermissions {
	/** Additional per-View restrictions for a registered plugin provider in the authorized host scope. */
	readonly resolveViewGrants?: (pluginName: string, providerKey: string) => Promise<ViewGrants>
	readonly levels: readonly XpertViewHostAccessLevel[]
	readonly scopeKey?: string
	readonly cacheKey?: string
	readonly activatesResource?: (manifest: XpertExtensionViewManifest) => boolean
	/** Additional restrictions on named Views and their operations. */
	readonly allows?: (viewKey: string, actionKey?: string) => boolean
}

export interface ViewHostDefinitionContract {
	readonly hostType: string
	readonly slots: XpertViewSlot[]

	/** Select the execution path before loading member data. A scoped grant requires explicit host support. */
	resolveViewAccess?(
		context: XpertViewHostContext,
		authorization?: ViewAuthorization
	): ViewHostAccess | Promise<ViewHostAccess>

	resolve(
		hostId: string,
		options?: ViewHostResolutionOptions
	): Promise<ViewHostResolution | null> | ViewHostResolution | null

	canRead(
		context: XpertViewHostContext,
		resolution: ViewHostResolution,
		options?: ViewHostResolutionOptions
	): Promise<boolean> | boolean

	prepareFileAction?(
		context: XpertResolvedViewHostContext,
		request: XpertViewActionRequest,
		file: ViewExtensionFileActionFile
	): Promise<XpertViewActionRequest> | XpertViewActionRequest
}
