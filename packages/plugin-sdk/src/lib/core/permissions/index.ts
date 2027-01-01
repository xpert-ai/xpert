/**
 * ===============================
 * Unified Permissions Definition
 * ===============================
 * Used by Agent / Plugin developers to declare required capabilities.
 * Core system will check and inject allowed resources accordingly.
 */

export * from './general'
export * from './operation'
export * from './handoff'
export * from './account-binding'
export * from './auth-login'
export * from './bound-identity-login'
export * from './sso-binding'
export * from './user'
export * from './speech-to-text'
export * from './video-generation'

import type {
  FileSystemPermission,
  IntegrationPermission,
  KnowledgePermission,
  LLMPermission,
  VectorStorePermission
} from './general'
import type { AccountBindingPermission } from './account-binding'
import type { BoundIdentityLoginPermission } from './bound-identity-login'
import type { HandoffPermission } from './handoff'
import type { SpeechToTextPermission } from './speech-to-text'
import type { SsoBindingPermission } from './sso-binding'
import type { UserPermission } from './user'
import type { VideoGenerationPermission } from './video-generation'

/** View API requests are intersected with host policy and the current user's access. */
export interface RuntimePermission {
  readonly type: 'runtime'
  readonly capability: string
  readonly operations: readonly string[]
  /** Limit project discovery to projects bound to the current assistant. */
  readonly assistantProjects?: true
  /** Allow a read-only Project directory to span the current resource Project. */
  readonly projectDirectory?: true
  /** Limit content discovery to one registered resource type. */
  readonly resourceType?: string
}

/**
 * Union type for all permissions
 */
export type Permission =
  | LLMPermission
  | VectorStorePermission
  | KnowledgePermission
  | FileSystemPermission
  | IntegrationPermission
  | AccountBindingPermission
  | BoundIdentityLoginPermission
  | SsoBindingPermission
  | UserPermission
  | HandoffPermission
  | SpeechToTextPermission
  | VideoGenerationPermission
  | RuntimePermission

/**
 * Permissions array type
 */
export type Permissions = Permission[]
