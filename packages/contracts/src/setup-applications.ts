import type { IOrganization } from './organization.model'
import type { I18nObject } from './i18n.model'
import type { IconDefinition } from './types'
import type { PluginApplicationCatalogItem } from './plugin-application'

/** The tenant's authorized default organization owns applications created during setup. */
export interface SetupApplicationsContext {
  organization: IOrganization
}

/** A curated application identity and its discovery presentation. */
export interface SetupApplicationRecommendation {
  pluginName: string
  appName: string
  displayName: string | I18nObject
  description?: string | I18nObject
  icon?: IconDefinition
}

/** Availability of the plugin required by an application. */
export type SetupApplicationAvailability =
  /** The runtime exposes the authoritative application definition. */
  | 'available'
  /** The curated plugin can be installed to provide this application. */
  | 'installable'
  /** Installation is persisted but the application is not yet active. */
  | 'activating'
  /** Discovery, compatibility or runtime validation prevents installation. */
  | 'unavailable'

/** Scoped application discovery; initialization authority remains with the loaded definition. */
export interface SetupApplicationCatalogItem extends SetupApplicationRecommendation {
  id: string
  availability: SetupApplicationAvailability
  application?: PluginApplicationCatalogItem
  errorMessage?: string
  /** The owning plugin is installed, but additional prerequisites are missing. */
  dependenciesMissing?: boolean
}

/** Installation and activation state of an application's complete plugin closure. */
export interface SetupApplicationPluginReadiness {
  ready: boolean
  plugins: Array<{ pluginName: string; version?: string; installed: boolean; ready: boolean }>
}
