import { SetMetadata } from '@nestjs/common'
import type { ApiPrincipalResourceScope, IUser } from '@xpert-ai/contracts'

export type ActionKey = `${string}.${string}`
export const RESOURCE_ACTION_METADATA = Symbol('resourceAction')
export const ResourceAction = (action: ActionKey): MethodDecorator => SetMetadata(RESOURCE_ACTION_METADATA, action)

export const RESOURCE_POLICY_KIND = Symbol('resourcePolicy')
export const ResourcePolicy = (kind: string): ClassDecorator => SetMetadata(RESOURCE_POLICY_KIND, kind)

/** Bound by the entry point, never constructed by spreading a client payload. */
export interface AuthorizationInput {
	readonly subject: IUser
	readonly resource: Readonly<ApiPrincipalResourceScope> | { readonly kind: string; readonly id: string }
	readonly action: ActionKey
	readonly context: {
		readonly organizationId: string | null
		/** Domain facts resolved by the caller for this subject and resource. */
		readonly access?: unknown
		readonly http?: {
			readonly method: string
			readonly endpointPermission: string
			readonly params: Readonly<Record<string, string | undefined>>
			readonly queryKeys: readonly string[]
			readonly headerNames: readonly string[]
		}
	}
}

/** Only a trusted resource policy can establish a grant and its effective endpoint permission. */
export interface ResourceGrant {
	readonly resourceId: string
	readonly role: string
	readonly permission?: string
	readonly sharedEndpointPermission?: string
	readonly cacheControl?: 'no-store'
}

export type AuthorizationDecision = { allowed: false } | ({ allowed: true } & ResourceGrant)

export interface ResourceAccessPolicy {
	/** Resolve the maximum grant permitted by the domain. Unknown actions must return no grant. */
	resolve(input: AuthorizationInput): ResourceGrant | undefined | Promise<ResourceGrant | undefined>
}
