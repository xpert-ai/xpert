import type { ApiPrincipalType } from './api-key.model'
import type { TClientSecretGrantSource } from './secret-token.model'

export enum RequestScopeLevel {
  TENANT = 'tenant',
  ORGANIZATION = 'organization'
}

export interface IRequestScopeContext {
  tenantId: string | null
  level: RequestScopeLevel
  organizationId: string | null
}

/** The authenticated origin of work, independent of the active execution identity. Grants no permissions. */
export interface IRequestInitiator {
  /** Authenticated actor when attributable. A resource owner is never inferred. */
  readonly userId?: string
  readonly tenantId: string
  /** Original organization, or null for tenant scope. */
  readonly organizationId: string | null
  readonly authenticationType: /** An authenticated platform member. */
    | 'user'
    /** A technical account acting on its own behalf. */
    | 'service'
    /** An API key or client secret, including restricted and delegated sessions. */
    | ApiPrincipalType
  /** Original delegation source, restricted to non-secret identifiers. */
  readonly grantSource?: Readonly<TClientSecretGrantSource>
}
