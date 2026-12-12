import type { IOrganization } from './organization.model'

/** Identity of an organization application, independent of its installation state. */
export interface OnboardingApplicationIdentity {
  pluginName: string
  appName: string
}

export type EntryOnboardingStatus =
  /** No explicit progress has been recorded. */
  | 'not_started'
  /** Saved work remains to be completed. */
  | 'in_progress'
  /** The responsible actor explicitly completed this task. */
  | 'completed'

/** Shared progress owned by one organization, not by its acting administrator. */
export interface OrganizationApplicationOnboardingProgress {
  status: EntryOnboardingStatus
  revision: number
  selectedApplications: OnboardingApplicationIdentity[]
  currentApplication: OnboardingApplicationIdentity | null
}

export type BosiOnboardingStep =
  /** Introduction before personal choices are made. */
  | 'intro'
  /** Personal connections and services are being selected. */
  | 'services'
  /** Capabilities and a default model are being selected. */
  | 'capabilities'

/** Personal choices are drafts; only the Assistant binding establishes creation. */
export interface PersonalBosiOnboardingProgress {
  step: BosiOnboardingStep
  capabilities: string[]
  modelId: string | null
  deferred: boolean
}

/** Menu learning is independent of organization provisioning and Assistant creation. */
export interface MenuOnboardingProgress {
  status: EntryOnboardingStatus
  currentStep: string | null
  deferred: boolean
}

/** Private progress and deferrals for the current user in one organization. */
export interface PersonalEntryOnboardingProgress {
  revision: number
  applicationsDeferred: boolean
  bosi: PersonalBosiOnboardingProgress
  menu: MenuOnboardingProgress
}

export type BosiEntryState =
  /** No Assistant or durable bootstrap operation exists. */
  | 'not_started'
  /** A durable Assistant bootstrap operation can be resumed. */
  | 'in_progress'
  /** An accessible personal Bosi is already published; welcome execution is independent. */
  | 'completed'
  /** Current authorization or the existing binding prevents setup. */
  | 'unavailable'

/** Authorized entry context; every write rechecks the current organization and permissions. */
export interface OrganizationOnboardingContext {
  organization: IOrganization
  enabled: boolean
  canManageApplications: boolean
  canCreateBosi: boolean
  applications: OrganizationApplicationOnboardingProgress | null
  personal: PersonalEntryOnboardingProgress
  bosiState: BosiEntryState
}

export type SaveOrganizationOnboardingProgress = Pick<
  OrganizationApplicationOnboardingProgress,
  'revision' | 'selectedApplications' | 'currentApplication'
>

export type SavePersonalOnboardingProgress =
  /** Only the owner's Bosi draft is changed; creation remains a separate authorized operation. */
  | { task: 'bosi'; revision: number; progress: PersonalBosiOnboardingProgress }
  /** Only the owner's menu learning state is changed. */
  | { task: 'menu'; revision: number; progress: MenuOnboardingProgress }

export type DeferEntryOnboardingTask =
  /** Defers the shared task only for the current actor. */
  | 'applications'
  /** Defers personal Assistant setup. */
  | 'bosi'
  /** Defers personal menu learning. */
  | 'menu'
