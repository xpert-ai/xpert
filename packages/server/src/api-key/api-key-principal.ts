import {
	API_PRINCIPAL_USER_ID_HEADER,
	ApiPrincipalType,
	IApiKey,
	IApiPrincipal,
	IUser,
	RequestScopeLevel
} from '@xpert-ai/contracts'
import { UnauthorizedException } from '@nestjs/common'
import type { IncomingMessage } from 'http'

export function buildApiKeyPrincipal(
	apiKey: IApiKey,
	options?: {
		principalType?: ApiPrincipalType
		actingUser?: IUser | null
		requestedUserId?: string | null
		requestedOrganizationId?: string | null
	}
): IApiPrincipal {
	const actingUser = options?.actingUser ?? apiKey.user
	if (!actingUser?.id || !apiKey.userId || actingUser.tenantId !== apiKey.tenantId) throw new UnauthorizedException()

	return {
		...actingUser,
		apiKey,
		resourceScope: apiKey.resourceScope ?? undefined,
		ownerUserId: apiKey.createdById ?? null,
		apiKeyUserId: apiKey.userId,
		requestedUserId: options?.requestedUserId ?? null,
		requestedOrganizationId: options?.requestedOrganizationId ?? null,
		principalType: options?.principalType ?? 'api_key'
	}
}

export function resolveApiKeyRequestedUserId(req: IncomingMessage) {
	return readRequestValue(req.headers?.[API_PRINCIPAL_USER_ID_HEADER])
}

export function resolveApiKeyRequestedOrganizationId(req: IncomingMessage) {
	return readRequestValue(req.headers?.['organization-id'])
}

export function applyTenantScopeHeaders(req: IncomingMessage) {
	if (!req?.headers) {
		return
	}

	delete req.headers['organization-id']
	req.headers['x-scope-level'] = RequestScopeLevel.TENANT
}

export function applyRequestedOrganizationScopeHeaders(req: IncomingMessage, requestedOrganizationId?: string | null) {
	const organizationId = readRequestValue(requestedOrganizationId)
	if (!req?.headers || !organizationId) {
		applyTenantScopeHeaders(req)
		return
	}

	req.headers['organization-id'] = organizationId
	req.headers['x-scope-level'] = RequestScopeLevel.ORGANIZATION
}

function readRequestValue(value: unknown) {
	if (Array.isArray(value)) {
		return value.map(readRequestValue).find(Boolean) ?? null
	}

	if (typeof value !== 'string') {
		return null
	}

	const normalized = value.trim()
	return normalized || null
}
