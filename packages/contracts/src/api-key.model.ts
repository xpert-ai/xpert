import { z } from 'zod'
import { IBasePerTenantAndOrganizationEntityModel } from './base-entity.model'
import { SecretTokenBindingType, TEnterpriseH5TokenScope, TClientSecretGrantSource } from './secret-token.model'
import { IUser } from './user.model'

/**
 * Represents an API key used for authentication and authorization.
 */
export interface IApiKey extends IBasePerTenantAndOrganizationEntityModel {
  /** Service credentials use sk-x- tokens. Personal credentials contain only the SHA-256 digest. */
  token: string
  name?: string
  /** Active human or service account bound at issuance, independent of the key creator. */
  userId: string
  /** Additional boundary on the account's permissions. Null grants no resource access by itself. */
  resourceScope: ApiPrincipalResourceScope | null
  validUntil?: Date
  expired?: boolean
  lastUsedAt?: Date
  /** Display prefix for one-time personal credentials. */
  prefix?: string | null
  revokedAt?: Date | null
  user?: IUser
}

/**
 * Optional request header used by third-party callers to explicitly set the
 * business user represented by the current request context.
 */
export const API_PRINCIPAL_USER_ID_HEADER = 'x-principal-user-id'

export type ApiPrincipalType = 'api_key' | 'client_secret'

/**
 * Credential-bound resource audience restored by authentication. This is not a
 * permission grant: tenant/organization, membership and operation checks still apply.
 * Only explicit persisted bindings may produce a scope; request parameters cannot widen it.
 */
export type ApiPrincipalResourceScope =
  /** One digital expert; thread/file operations must additionally match that expert. */
  | { kind: 'assistant'; xpertId: string }
  /** One workspace; membership and operation policy determine which resources are accessible. */
  | { kind: 'workspace'; workspaceId: string }
  /** One knowledge base and its own documents, subject to current access checks. */
  | { kind: 'knowledgebase'; knowledgebaseId: string }
  /** One Project audience. Access requires current authorization for the Project and the requested resource. */
  | { kind: 'project'; projectId: string }
  /** One shared conversation; never grants direct access to members' Assistant runtime threads. */
  | { kind: 'conversation'; conversationId: string }

const resourceId = z
  .string()
  .min(1)
  .refine((id) => id.trim() === id)

/** A resource boundary must contain exactly the identifier for its declared kind. */
export const apiPrincipalResourceScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assistant'), xpertId: resourceId }).strict(),
  z.object({ kind: z.literal('workspace'), workspaceId: resourceId }).strict(),
  z.object({ kind: z.literal('knowledgebase'), knowledgebaseId: resourceId }).strict(),
  z.object({ kind: z.literal('project'), projectId: resourceId }).strict(),
  z.object({ kind: z.literal('conversation'), conversationId: resourceId }).strict()
])

/** Returns the bound resource ID. Its meaning is scoped to the resource kind. */
export function getPrincipalResourceId(scope: ApiPrincipalResourceScope): string {
  switch (scope.kind) {
    case 'assistant':
      return scope.xpertId
    case 'workspace':
      return scope.workspaceId
    case 'knowledgebase':
      return scope.knowledgebaseId
    case 'project':
      return scope.projectId
    case 'conversation':
      return scope.conversationId
  }
  scope satisfies never
  throw new TypeError('Unsupported principal resource scope')
}

export interface IApiPrincipal extends IUser {
  principalType: ApiPrincipalType
  /** Real backing credential metadata. Resource authorization uses resourceScope. */
  apiKey?: IApiKey
  /**
   * Binding target kind for short-lived client_secret principals.
   * This is an authorization discriminator, not creator metadata: ownerUserId/
   * createdById can be present for every binding type and must not be used to
   * infer how secret_token.entityId should be resolved.
   * Examples:
   * - api_key => secret_token.entityId is the backing ApiKey id
   * - user_xpert => secret_token.entityId is the user-authorized xpert id
   * - public_xpert => secret_token.entityId is the public xpert id
   */
  clientSecretBindingType?: SecretTokenBindingType | null
  clientSecretId?: string | null
  /** Canonical resource audience. Undefined means no normalized resource binding, not unrestricted permission. */
  resourceScope?: ApiPrincipalResourceScope
  /** Absolute expiry for long-lived streams to recheck after the initial authentication. */
  clientSecretExpiresAt?: Date
  /** Exact enterprise H5 channel carried by an enterprise client secret. */
  enterpriseH5Scope?: TEnterpriseH5TokenScope | null
  /** Original authorization source for live checks; resourceScope separately limits the accessible resources. */
  grantSource?: TClientSecretGrantSource | null
  /**
   * Resource owner / key creator. Used for audit and ownership metadata.
   */
  ownerUserId?: string | null
  /**
   * Identity bound to the API key, independent of a delegated actor.
   */
  apiKeyUserId?: string | null
  /**
   * Explicit business user id requested by the caller via x-principal-user-id.
   */
  requestedUserId?: string | null
  /**
   * Original organization context requested by the caller before api-key
   * authentication normalized the request into tenant scope.
   */
  requestedOrganizationId?: string | null
}
