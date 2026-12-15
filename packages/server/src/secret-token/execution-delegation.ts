import { z } from 'zod'
import { resourceScopeFromApiKey } from '../api-key/api-key-principal'
import type { QueryBus } from '@nestjs/cqrs'
import {
	clientSecretGrantSourceSchema,
	type ApiPrincipalType,
	type ApiPrincipalResourceScope,
	type TClientSecretGrantSource,
	type TEnterpriseH5TokenScope,
	type IUser,
	type IApiKey,
	type IApiPrincipal,
	ApiKeyBindingType,
	ENTERPRISE_H5_PLATFORMS,
	SecretTokenBindingType,
	UserType
} from '@xpert-ai/contracts'
import { currentTaskExecution } from '../task-control/task-control.context'
import { AssertUserXpertGrantQuery } from './assert-user-xpert-grant.query'

const REDACTED_API_KEY_TOKEN = '[managed-queue-delegation]'

/**
 * Server-derived, non-secret technical delegation captured separately from
 * the business actor. API key tokens are never persisted in BullMQ.
 */
export type ExecutionDelegationSnapshot = {
	tenantId: string
	organizationId?: string | null
	principalType: ApiPrincipalType
	ownerUserId?: string | null
	apiKeyUserId?: string | null
	requestedUserId?: string | null
	requestedOrganizationId?: string | null
	clientSecretBindingType?: SecretTokenBindingType | null
	clientSecretId?: string | null
	enterpriseH5Scope?: TEnterpriseH5TokenScope | null
	/** Canonical audience; restored independently of credential metadata. */
	resourceScope?: ApiPrincipalResourceScope
	/** ISO expiry retained for conversation credentials and stream authorization. */
	clientSecretExpiresAt?: string
	/** Interactive delegation stays subject to credential expiry even when its source is known. */
	grantSource?: TClientSecretGrantSource
	/** Only admitted host executions can outlive the original credential. */
	executionGrant?: TClientSecretGrantSource
	/** @deprecated Using type/entityId for resource checks; old queued jobs are normalized on restoration. */
	apiKey?: {
		type?: ApiKeyBindingType
		entityId?: string | null
		tenantId: string
		organizationId?: string | null
		userId?: string | null
	}
}

export const executionDelegationSchema = z.object({
	tenantId: z.string().uuid(),
	organizationId: z.string().uuid().nullish(),
	principalType: z.enum(['api_key', 'client_secret']),
	ownerUserId: z.string().nullish(),
	apiKeyUserId: z.string().nullish(),
	requestedUserId: z.string().nullish(),
	requestedOrganizationId: z.string().nullish(),
	clientSecretBindingType: z.nativeEnum(SecretTokenBindingType).nullish(),
	clientSecretId: z.string().nullish(),
	enterpriseH5Scope: z.object({ platform: z.enum(ENTERPRISE_H5_PLATFORMS), integrationId: z.string() }).nullish(),
	resourceScope: z
		.discriminatedUnion('kind', [
			z.object({ kind: z.literal('assistant'), xpertId: z.string() }),
			z.object({ kind: z.literal('workspace'), workspaceId: z.string() }),
			z.object({ kind: z.literal('conversation'), conversationId: z.string() })
		])
		.optional(),
	clientSecretExpiresAt: z.string().datetime().optional(),
	grantSource: clientSecretGrantSourceSchema.optional(),
	executionGrant: clientSecretGrantSourceSchema.optional(),
	apiKey: z
		.object({
			type: z.nativeEnum(ApiKeyBindingType).optional(),
			entityId: z.string().nullish(),
			tenantId: z.string(),
			organizationId: z.string().nullish(),
			userId: z.string().nullish()
		})
		.optional()
})

export function captureExecutionDelegation(
	principal: IApiPrincipal,
	currentTenantId: string,
	effectiveOrganizationId: string | null
): ExecutionDelegationSnapshot {
	const apiKey = principal.apiKey
	return {
		tenantId: currentTenantId,
		organizationId: effectiveOrganizationId || null,
		principalType: principal.principalType,
		ownerUserId: normalizeIdentityId(principal.ownerUserId),
		apiKeyUserId: normalizeIdentityId(principal.apiKeyUserId),
		requestedUserId: normalizeIdentityId(principal.requestedUserId),
		requestedOrganizationId: normalizeIdentityId(principal.requestedOrganizationId),
		clientSecretBindingType: principal.clientSecretBindingType ?? null,
		clientSecretId: normalizeIdentityId(principal.clientSecretId),
		enterpriseH5Scope: principal.enterpriseH5Scope ?? null,
		resourceScope: principal.resourceScope,
		clientSecretExpiresAt: principal.clientSecretExpiresAt?.toISOString(),
		...captureGrantSource(principal),
		apiKey: apiKey
			? {
					...(apiKey.type ? { type: apiKey.type } : {}),
					entityId: normalizeIdentityId(apiKey.entityId),
					tenantId: normalizeIdentityId(apiKey.tenantId) || currentTenantId,
					organizationId: normalizeIdentityId(apiKey.organizationId),
					userId: normalizeIdentityId(apiKey.userId)
				}
			: undefined
	}
}

export function normalizeIdentityId(value: unknown): string | null {
	if (typeof value === 'number' && Number.isFinite(value)) {
		return String(value)
	}
	if (typeof value !== 'string') {
		return null
	}
	return value.trim() || null
}

// Provenance is never an authorization decision. Both paths recheck the original grant.
function captureGrantSource(principal: IApiPrincipal) {
	if (principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT || !principal.grantSource) return {}
	const source = clientSecretGrantSourceSchema.parse(principal.grantSource)
	return currentTaskExecution() ? { executionGrant: source } : { grantSource: source }
}

export function restoreExecutionDelegation(
	actor: IUser,
	snapshot: ExecutionDelegationSnapshot,
	tenantId: string | undefined,
	organizationId: string | undefined
): IApiPrincipal {
	if (!tenantId || snapshot.tenantId !== tenantId)
		throw new Error('Managed queue delegation tenant does not match the job envelope')
	if ((snapshot.organizationId ?? null) !== (organizationId ?? null))
		throw new Error('Managed queue delegation organization does not match the job envelope')
	if (snapshot.executionGrant && snapshot.grantSource) throw new Error('Invalid execution delegation')
	if (
		snapshot.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
		(snapshot.requestedOrganizationId ?? null) !== (organizationId ?? null)
	)
		throw new Error('Invalid execution delegation')
	const source = snapshot.executionGrant ?? snapshot.grantSource
	if (snapshot.clientSecretExpiresAt) {
		const expires = Date.parse(snapshot.clientSecretExpiresAt)
		if (!Number.isFinite(expires) || (!snapshot.executionGrant && expires <= Date.now()))
			throw new Error('Managed queue delegation expired')
	}
	const apiKey: IApiKey | undefined = snapshot.apiKey
		? {
				token: REDACTED_API_KEY_TOKEN,
				tenantId: snapshot.apiKey.tenantId,
				...(snapshot.apiKey.type ? { type: snapshot.apiKey.type } : {}),
				...(snapshot.apiKey.entityId ? { entityId: snapshot.apiKey.entityId } : {}),
				...(snapshot.apiKey.organizationId ? { organizationId: snapshot.apiKey.organizationId } : {}),
				...(snapshot.apiKey.userId ? { userId: snapshot.apiKey.userId } : {})
			}
		: undefined

	return {
		...actor,
		...(source ? { grantSource: clientSecretGrantSourceSchema.parse(source) } : {}),
		tenantId,
		principalType: snapshot.principalType,
		apiKey,
		// @deprecated Old persisted jobs may have only an API key binding.
		// Normalize here once; consumers never fall back to that representation.
		resourceScope: snapshot.resourceScope ?? (apiKey ? resourceScopeFromApiKey(apiKey) : undefined),
		clientSecretExpiresAt: snapshot.clientSecretExpiresAt ? new Date(snapshot.clientSecretExpiresAt) : undefined,
		ownerUserId: snapshot.ownerUserId ?? null,
		apiKeyUserId: snapshot.apiKeyUserId ?? null,
		requestedUserId: snapshot.requestedUserId ?? null,
		requestedOrganizationId: snapshot.requestedOrganizationId ?? null,
		clientSecretBindingType: snapshot.clientSecretBindingType ?? null,
		clientSecretId: snapshot.clientSecretId ?? null,
		enterpriseH5Scope: snapshot.enterpriseH5Scope ?? null
	}
}

export async function authorizeExecutionDelegation(queries: QueryBus, principal: IApiPrincipal) {
	if (!principal.grantSource && principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT) return
	if (
		principal.principalType !== 'client_secret' ||
		principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
		!principal.clientSecretId ||
		!Number.isFinite(principal.clientSecretExpiresAt?.getTime()) ||
		principal.type !== UserType.USER ||
		!principal.id ||
		principal.id !== principal.requestedUserId ||
		principal.resourceScope?.kind !== 'assistant' ||
		!principal.resourceScope.xpertId?.trim()
	)
		throw new Error('Invalid execution delegation')
	await queries.execute(new AssertUserXpertGrantQuery())
}
