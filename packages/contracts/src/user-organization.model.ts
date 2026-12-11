import { IBasePerTenantAndOrganizationEntityModel } from './base-entity.model'
import { LanguagesEnum, IUser } from './user.model'

export interface IUserOrganizationPreferences {
  defaultWorkspaceId?: string | null
  entryGuides?: IUserOrganizationEntryGuidePreferences | null
}

export const USER_ORGANIZATION_ENTRY_GUIDE_BOSI = 'bosi'
/** @deprecated Historical guide key retained for existing clients and saved preferences. */
export const USER_ORGANIZATION_ENTRY_GUIDE_CLAWXPERT = 'clawxpert'

export type IUserOrganizationEntryGuideKey =
  | typeof USER_ORGANIZATION_ENTRY_GUIDE_BOSI
  | typeof USER_ORGANIZATION_ENTRY_GUIDE_CLAWXPERT

export interface IUserOrganizationEntryGuidePreference {
  autoShownAt?: string | null
}

export interface IUserOrganizationEntryGuidePreferences {
  bosi?: IUserOrganizationEntryGuidePreference | null
  /** @deprecated Historical Bosi guide progress. */
  clawxpert?: IUserOrganizationEntryGuidePreference | null
}

export function isUserOrganizationEntryGuideKey(value: string): value is IUserOrganizationEntryGuideKey {
  return value === USER_ORGANIZATION_ENTRY_GUIDE_BOSI || value === USER_ORGANIZATION_ENTRY_GUIDE_CLAWXPERT
}

/** Both public identities refer to the same completed entry guide. */
export function hasUserOrganizationEntryGuideAutoShown(preferences: IUserOrganizationPreferences | null | undefined) {
  return !!(preferences?.entryGuides?.bosi?.autoShownAt || preferences?.entryGuides?.clawxpert?.autoShownAt)
}

export interface IUserOrganization extends IBasePerTenantAndOrganizationEntityModel {
  userId: string
  isDefault: boolean
  isActive: boolean
  preferences?: IUserOrganizationPreferences | null
  user?: IUser
}

export interface IUserOrganizationFindInput extends IBasePerTenantAndOrganizationEntityModel {
  id?: string
  userId?: string
  isDefault?: boolean
  isActive?: boolean
}

export interface IUserOrganizationCreateInput extends IBasePerTenantAndOrganizationEntityModel {
  userId: string
  isDefault?: boolean
  isActive?: boolean
}

export interface IUserOrganizationDeleteInput {
  userOrganizationId: string
  requestingUser: IUser
  language?: LanguagesEnum
}
