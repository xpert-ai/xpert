import type {
  ManagedSkillRead,
  SkillPageInput,
  SkillPage,
  ManagedSkillSummary,
  ManagedSkillDetail,
  SkillRequestSummary,
  SkillRequestStatus,
  SkillFeedbackInput,
  SkillTriageInput,
  AuthorManagedSkill,
  SubmitSkillChange,
  SkillAdoptionChoiceInput,
  SkillVerificationInput,
  SkillDeliveryStart,
  ProjectPipelineStartReceipt,
  SkillRegistrationOptions,
  RegisterManagedSkill,
  SkillEvaluationSuiteInput,
  SkillEvaluationSuiteReceipt
} from '@xpert-ai/contracts'
import { createRuntimeCapability } from '../../core/runtime-capability'

/** Skill improvement lifecycle shared by engineering tools and user-facing feedback views.
 * The host supplies the authenticated actor; every call rechecks live domain access.
 * Evolution owns approval and publication; adoption and verification require explicit user choices. */
export interface SkillEngineeringApi {
  /**
   * Start or recover configured delivery work for one feedback request.
   * The receipt identifies orchestration progress; completed stages require their own domain evidence.
   */
  startDelivery(input: SkillDeliveryStart): Promise<ProjectPipelineStartReceipt>

  /** Discover accessible managed skills before selecting one for inspection or improvement. */
  catalog(input: SkillPageInput): Promise<SkillPage<ManagedSkillSummary>>

  /** Inspect the current draft, runtime file manifest, delivery bindings and available engineering actions. */
  get(skillId: string): Promise<ManagedSkillDetail>

  /** Read a declared runtime text file at the inspected draft revision for diagnosis or candidate authoring. */
  readFile(input: {
    skillId: string
    path: string
    expectedRevision: number
  }): Promise<{ path: string; content: string; sha256: string; revision: number }>

  /** List a skill's shared feedback for triage, including expected/actual behavior and linked Evolution changes. */
  requests(
    skillId: string,
    input: SkillPageInput
  ): Promise<SkillPage<SkillRequestSummary & { changeId: string | null; expected: string; actual: string }>>

  /**
   * Record whether feedback calls for a skill change or another kind of intervention.
   * Skill defects and capability gaps start or advance the configured delivery workflow.
   */
  triage(requestId: string, input: SkillTriageInput): Promise<SkillRequestSummary>

  /**
   * Prepare changed runtime files as a Git candidate and PR linked to the feedback they address.
   * The candidate updates the engineering draft; publication and consumer adoption remain separate steps.
   */
  author(skillId: string, input: AuthorManagedSkill): Promise<ManagedSkillSummary>

  /** Submit the current candidate to Evolution for independent evaluation and review; track progress by change ID. */
  submit(skillId: string, input: SubmitSkillChange): Promise<{ changeId: string; status: string }>

  /** Follow the caller's own feedback through delivery, available fixes, Project adoption and verification. */
  mine(input: SkillPageInput): Promise<SkillPage<SkillRequestStatus>>

  /**
   * Find the caller's recorded skill reads in a Project as execution/version anchors for feedback.
   * A read establishes which skill was loaded; it does not establish a successful business outcome.
   */
  recentReads(projectId: string): Promise<{ items: ManagedSkillRead[] }>

  /**
   * Share an improvement request tied to the caller's recorded skill use and exact version.
   * The shared material is the supplied feedback and execution reference, not the underlying execution messages.
   */
  feedback(input: SkillFeedbackInput): Promise<SkillRequestSummary>

  /**
   * Apply the feedback owner's explicit choice to defer or adopt a published fix in the original Project.
   * Adoption changes the version used by subsequent runs; outcome verification is recorded separately.
   */
  choose(requestId: string, input: SkillAdoptionChoiceInput): Promise<SkillRequestStatus>

  /** Find post-adoption runs eligible as verification evidence; the user's verdict is recorded through verify. */
  verificationExecutions(requestId: string): Promise<{ items: { executionId: string; createdAt: string }[] }>

  /** Record the feedback owner's confirmed/still-failing verdict against a fresh run of the adopted version. */
  verify(requestId: string, input: SkillVerificationInput): Promise<SkillRequestStatus>
}
export const SkillEngineeringRuntimeCapability = createRuntimeCapability<SkillEngineeringApi>(
  'platform.skills.engineering',
  { description: 'Authorized skill engineering and user feedback operations; Evolution owns publication.' }
)

/** Workbench administration only. These operations are deliberately absent from Agent middleware tools. */
export interface SkillEngineeringManagementApi {
  /** Discover repository and reviewer candidates, and any existing skill binding, before Project registration. */
  registrationOptions(projectId: string): Promise<SkillRegistrationOptions>

  /**
   * Bring a Git-backed skill under an engineering Project with an initial draft snapshot and independent reviewers.
   * Registration establishes governance; a usable published version still follows the evaluation and release lifecycle.
   */
  register(input: RegisterManagedSkill): Promise<ManagedSkillSummary>

  /**
   * Freeze an independent reviewer's evaluation inputs and expected outcomes as an immutable suite for candidate comparison.
   * Expected answers stay outside candidate authoring and runtime execution; freezing alone does not run evaluation.
   * Retries return the original receipt and revision without restoring a superseded suite.
   */
  freezeEvaluation(skillId: string, input: SkillEvaluationSuiteInput): Promise<SkillEvaluationSuiteReceipt>
}
export const SkillEngineeringManagementRuntimeCapability = createRuntimeCapability<SkillEngineeringManagementApi>(
  'platform.skills.engineering_management',
  { description: 'Scoped human registration and independent evaluation configuration in Workbench.' }
)
