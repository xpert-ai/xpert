import { IBasePerTenantAndOrganizationEntityModel } from '../base-entity.model'
import type { I18nObject } from '../i18n.model'
import type { IconDefinition } from '../types'

/**
 * The audience allowed to open a platform-managed Artifact link.
 *
 * This answers "who may open this link", independently of version selection,
 * expiry/revocation, downloads, and the Artifact type's source-access policy.
 * It does not grant editing rights or delegate the publisher's data-query identity.
 * A live presentation may be visible while its viewer cannot query a data source.
 *
 * New modes must define their trusted identity/credential and server-side audience
 * check; declaring a mode here does not make every Artifact type support it.
 */
export type ArtifactAccessMode =
  /** Personal access: the authenticated link creator or explicitly bound owner. */
  | 'owner_only'
  /** Collaboration access: authenticated users who currently have read access to the linked Xpert workspace. */
  | 'workspace_all'
  /** Organization-wide access: any current active member of the linked organization in the same tenant. */
  | 'organization_all'
  /**
   * Recipient-specific access: authenticated active organization members matching
   * an explicit allowlist of platform-recognized principals, currently users or
   * organizations. Additional principal kinds require an authoritative resolver.
   */
  | 'custom_principals'
  /**
   * Public distribution: no login or separate access token is required. Anyone
   * with the URL may open it; an unlisted or hard-to-guess URL is not private access.
   */
  | 'public_link'
  /**
   * Temporary preview capability: a valid bearer token authorizes its holder,
   * without requiring a named user login. Intended for short-lived previews,
   * not a general long-lived API key or delegated live-data authorization.
   */
  | 'signed_preview'
  /**
   * Durable bearer access: possession of a revocable token opens one approved
   * published version without a platform login. Live queries require separate,
   * explicit source-sharing consent; the token grants no account or Project access.
   */
  | 'token_link'

/** Lifecycle state of an Artifact container. */
export type ArtifactStatus = 'active' | 'archived' | 'deleted'

/** Lifecycle state of an immutable Artifact content version. */
export type ArtifactVersionStatus = 'active' | 'deleted'

/** Lifecycle state of a public or scoped Artifact access entrypoint. */
export type ArtifactLinkStatus = 'active' | 'revoked' | 'expired'

/** Artifact rendering/download family used by viewers and security policy. */
export type ArtifactKind = 'html' | 'markdown' | 'pdf' | 'pptx' | 'image' | 'file' | 'site' | 'presentation'

export type ArtifactTypeReference = { pluginName: string; resourceType: string }
/** Display metadata from the registered type; never inferred from the Artifact's filename or title. */
export type ArtifactTypeDescriptor = ArtifactTypeReference & { title?: I18nObject; icon?: IconDefinition }
/** Host-selected installation scope is persisted so a missing type cannot silently fall back. */
export type ArtifactTypeBinding = ArtifactTypeReference & { scopeKey: string }

/** Whether an Artifact link follows the latest version or pins one immutable version. */
export type ArtifactLinkVersionMode = 'latest' | 'version'

/** Browser presentation hint for Artifact responses. */
export type ArtifactLinkDisposition = 'inline' | 'attachment'

/** HTML safety profile applied when serving interactive or strict single-file HTML. */
export type ArtifactSafeHtmlProfile = 'strict' | 'interactive'

/** Audited events emitted by Artifact open/download/management flows. */
export type ArtifactAccessEvent =
  | 'access'
  | 'download'
  | 'denied'
  | 'revoked'
  | 'expired'
  | 'archived'
  | 'deleted'
  | 'type_repaired'

/**
 * Persistable reference to a Workspace Files object.
 *
 * The platform stores Artifact bytes in Workspace Files and keeps only this
 * portable reference in Artifact metadata, so async jobs and public controllers
 * can resolve content without leaking host filesystem paths.
 */
export interface IArtifactWorkspaceFileReference {
  source: 'platform.workspace.files'
  filePath: string
  workspacePath: string
  tenantId?: string | null
  userId?: string | null
  workspaceId?: string | null
  organizationId?: string | null
  catalog?: 'projects' | 'users' | 'knowledges' | 'skills' | 'xperts' | 'user-xperts' | 'workspaces' | null
  scopeId?: string | null
  projectId?: string | null
  knowledgeId?: string | null
  rootId?: string | null
  xpertId?: string | null
  isolateByUser?: boolean | null
  originalName?: string | null
  name?: string | null
  mimeType?: string | null
  size?: number | null
}

/**
 * Artifact is the durable product object created by Agents/plugins.
 *
 * It is a stable container for versioned content such as generated HTML, PDFs,
 * decks, images, static sites, or other files. Content bytes live in versions;
 * this record owns source identity, scope, title, and current-version pointer.
 */
export interface IArtifact extends IBasePerTenantAndOrganizationEntityModel {
  typeBinding?: ArtifactTypeBinding | null
  /** Optional resource authorization provider; authorizes the existing resourceId in addition to link access. */
  authorizationProviderKey?: string | null
  pluginName: string
  resourceType: string
  resourceId: string
  checksum?: string | null
  kind: ArtifactKind
  status: ArtifactStatus
  title?: string | null
  description?: string | null
  currentVersionId?: string | null
  currentVersion?: IArtifactVersion | null
  workspaceId?: string | null
  projectId?: string | null
  xpertId?: string | null
  /** Personal owner; null with projectId denotes Project ownership, independent of resource authorization. */
  userId?: string | null
  metadata?: Record<string, unknown> | null
}

/**
 * Immutable content version of an Artifact.
 *
 * Version rows point at a Workspace Files reference and include enough content
 * metadata to validate checksums, serve downloads, and reproduce a fixed share.
 */
export interface IArtifactVersion extends IBasePerTenantAndOrganizationEntityModel {
  artifact?: IArtifact | null
  artifactId: string
  versionNumber: number
  status: ArtifactVersionStatus
  idempotencyKey?: string | null
  sourceVersionId?: string | null
  checksum?: string | null
  workspaceFileRef: IArtifactWorkspaceFileReference
  mimeType: string
  fileName?: string | null
  title?: string | null
  description?: string | null
  size?: number | null
  sha256?: string | null
  workspaceId?: string | null
  projectId?: string | null
  xpertId?: string | null
  userId?: string | null
  metadata?: Record<string, unknown> | null
}

/** Persisted mutable working copy, separate from immutable Artifact versions. */
export interface IArtifactDraft extends IBasePerTenantAndOrganizationEntityModel {
  artifactId: string
  revision: number
  baseVersionId: string | null
  publishedRevision: number | null
  publishedVersionId: string | null
  content: {
    workspaceFileRef: IArtifactWorkspaceFileReference
    mimeType: string
    title?: string | null
    sha256?: string | null
    metadata?: Record<string, unknown> | null
  }
}

/**
 * Access entrypoint for an Artifact.
 *
 * A link owns the externally copied slug/public URL, access policy, optional
 * pinned version, and counters. It can point to `latest` or a fixed version.
 */
export interface IArtifactLink extends IBasePerTenantAndOrganizationEntityModel {
  artifact?: IArtifact | null
  artifactId: string
  artifactVersionId?: string | null
  shareKey?: string | null
  versionMode: ArtifactLinkVersionMode
  slug: string
  publicUrl: string
  accessMode: ArtifactAccessMode
  status: ArtifactLinkStatus
  customPrincipals?: string[] | null
  tokenHash?: string | null
  expiresAt?: Date | null
  revokedAt?: Date | null
  accessCount: number
  downloadCount: number
  disposition: ArtifactLinkDisposition
  allowDownload: boolean
  safeHtmlProfile?: ArtifactSafeHtmlProfile | null
  workspaceId?: string | null
  projectId?: string | null
  xpertId?: string | null
  userId?: string | null
  metadata?: Record<string, unknown> | null
}

/**
 * Append-only audit row for Artifact access and lifecycle events.
 *
 * Logs intentionally store hashes/summaries rather than public tokens or file
 * contents, so public access remains auditable without leaking sensitive data.
 */
export interface IArtifactAccessLog extends IBasePerTenantAndOrganizationEntityModel {
  link?: IArtifactLink | null
  linkId?: string | null
  artifactId?: string | null
  slug: string
  event: ArtifactAccessEvent
  accessMode?: ArtifactAccessMode | null
  principalUserId?: string | null
  ipHash?: string | null
  userAgent?: string | null
  statusCode?: number | null
  error?: string | null
  metadata?: Record<string, unknown> | null
}
