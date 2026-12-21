import type { I18nObject } from './types'
import type { XpertViewFileAccessPurpose } from './view-extension/model'

/** One tool from a verified Middleware source in this application. */
export interface XpertAppToolGrant {
  readonly provider: string
  readonly toolName: string
  readonly operations: readonly string[]
  readonly projection: string
}

/** Operations within a single registered human action. */
export interface XpertAppActionGrant {
  readonly actionKey: string
  readonly operations: readonly string[]
}

/** Local page identity and maximum data and action scope within one View. */
export interface XpertAppPageGrant {
  readonly pageKey: string
  readonly projection: string
  readonly actions: readonly XpertAppActionGrant[]
  readonly filePurposes?: readonly XpertViewFileAccessPurpose[]
}

/** A public Workbench key and the pages eligible in its owning application. */
export interface XpertAppWorkbenchGrant {
  readonly viewKey: string
  readonly pages: readonly XpertAppPageGrant[]
}

/** Resource ceiling without identity, ownership or account-level authority. */
export interface XpertAppRoleAccess {
  readonly tools: readonly XpertAppToolGrant[]
  readonly views: readonly XpertAppWorkbenchGrant[]
  /** Preferred location within the declared resource ceiling. */
  readonly landing?: {
    readonly viewKey: string
    readonly pageKey: string
  }
}

/** Portable suggestion, with no appointment or authorization semantics. */
export interface XpertAppRoleRef {
  pluginName: string
  appName: string
  roleKey: string
}

/** Standard responsibility defined by its owning application. */
export interface XpertAppRoleDefinition {
  key: string
  title: I18nObject
  /** All dependencies require verified features of the owning plugin. */
  requiredFeatures: string[]
  /** Upper bound on resources of the owning application. */
  access: XpertAppRoleAccess
}

/** Effective responsibility for this provider only. No account authority. */
export interface XpertResolvedAppRole {
  readonly pluginName: string
  readonly appName: string
  readonly roleKey: string
  /** Identity of the active appointment, restricted to the trusted provider. */
  readonly appointmentId: string
  /** Effective subset limited to the receiving provider and this invocation. */
  readonly access: XpertAppRoleAccess
}
