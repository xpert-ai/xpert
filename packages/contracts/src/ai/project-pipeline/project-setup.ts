import type { ProjectPipelineScenario, ProjectPipelineScenarioTarget } from '../../plugin'
import type { I18nObject } from '../../types'
import type { XpertProjectTypeRef } from '../xpert-project-type.model'
import type { ProjectPipelineConfigurationForm, ProjectPipelineCatalogConfigure } from './configuration-form'

export * from './project-setup.schema'

/** An exact, user-visible scenario and template selection. */
export interface ProjectSetupChoice extends ProjectPipelineScenarioTarget {
  sopKey: string
}

/** A preview may omit the selection while discovering applicable scenarios. */
export interface ProjectSetupPreviewInput {
  projectType: XpertProjectTypeRef
  /** Required for new projects. Existing projects may first discover accessible entries. */
  entryXpertId?: string
  choice?: ProjectSetupChoice
  /** Appointment identities indexed by Assistant executor slot. */
  appointmentIds?: Record<string, string>
}

/** Editable inputs for an initial binding, excluding identity and authority. */
export type ProjectSetupInitialSettings = Pick<
  ProjectPipelineCatalogConfigure,
  'parameters' | 'runtimes' | 'nativeModelBudget'
>

/** Effective values for one exact target. A projected ID does not prove persistence. */
export interface ProjectSetupInitialPipeline {
  form: ProjectPipelineConfigurationForm
  settings: ProjectSetupInitialSettings
  expectedBindingId: string
  /** Present only when the effective configuration can be fully resolved. */
  expectedConfigurationDigest?: string
}

/** One creation intent in the authenticated tenant, organization and user scope. */
export interface ProjectSetupNewPreviewInput extends ProjectSetupPreviewInput {
  requestId: string
  entryXpertId: string
  /** An unnamed preview is for discovery only. */
  name?: string
  initialSettings?: ProjectSetupInitialSettings
}

/** A selectable entry or a visible member in the proposed membership change. */
export interface ProjectSetupAssistant {
  xpertId: string
  title: string
}

/** An eligible appointment visible to the current manager in one slot. */
export interface ProjectSetupCandidate extends ProjectSetupAssistant {
  appointmentId: string
  alreadyLinked: boolean
}

/** A single Assistant slot. Several slots may refer to the same role. */
export interface ProjectSetupSlot {
  slot: string
  roleKey: string
  label: I18nObject
  candidates: ProjectSetupCandidate[]
}

/** Availability gaps do not convey authority to bypass a prerequisite. */
export interface ProjectSetupIssue {
  code: string
  slot?: string
  sopKey?: string
  target?: ProjectPipelineScenarioTarget
}

/** The authorized projection of one proposed change. */
export interface ProjectSetupPreview {
  /** The existing or prospective project identity. It conveys no access rights. */
  projectId: string
  entries: ProjectSetupAssistant[]
  installationLabel?: string
  /** Visible business entry for the selected scenario, if resolvable. */
  launchAssistant?: ProjectSetupAssistant
  requiresInstallationLink: boolean
  scenarios: ProjectPipelineScenario[]
  slots: ProjectSetupSlot[]
  /** Resolved singletons and explicit selections, keyed by slot. */
  appointmentIds: Record<string, string>
  existing: ProjectSetupAssistant[]
  additions: ProjectSetupAssistant[]
  issues: ProjectSetupIssue[]
  /** Only available for new projects with an exact target selection. */
  initialPipeline?: ProjectSetupInitialPipeline
  /** Bound to the entire confirmable selection and its effective values. */
  previewDigest?: string
}

/** Confirmation is bound to one actor, subject, selection and preview. */
export interface ProjectSetupConfirmInput {
  projectType: XpertProjectTypeRef
  entryXpertId: string
  choice: ProjectSetupChoice
  appointmentIds: Record<string, string>
  previewDigest: string
}

/** A single, explicit creation intent. */
export interface ProjectSetupCreateInput extends ProjectSetupConfirmInput {
  /** Stable UUID for this creation intent only. */
  requestId: string
  name: string
  initialSettings: ProjectSetupInitialSettings
}

/** Explicit owner consent is required to attach a previously unbound project. */
export interface ProjectSetupApplyInput extends ProjectSetupConfirmInput {
  confirmInstallationLink: boolean
}

/** Result of the current membership change, independent of binding and execution. */
export interface ProjectSetupResult {
  projectId: string
  /** Counts new Assistant relationships in this transaction only. */
  addedCount: number
  installationLinked: boolean
}

/** The binding result is independent of project persistence and execution. */
export type ProjectSetupPipelineResult =
  /** The saved binding and its effective configuration were verified. */
  | { status: 'configured'; bindingId: string; revision: number; definitionDigest: string }
  /** A required step prevented the initial save from being attempted. */
  | { status: 'not_attempted'; issue: ProjectSetupIssue }
  /** The intended binding was definitively rejected or a different binding took precedence. */
  | { status: 'rejected'; issue: ProjectSetupIssue }
  /** Completion has not been established. The intended binding must be checked first. */
  | { status: 'unknown'; issue: ProjectSetupIssue }

/** A committed project can require further initialization or configuration. */
export interface ProjectSetupCreateResult extends ProjectSetupResult {
  initializationPending: boolean
  pipeline: ProjectSetupPipelineResult
}
