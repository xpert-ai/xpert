import type {
  ProjectPipelineResponsibilities,
  ProjectPipelineParticipantUpdate,
  ProjectPipelineDefinition,
  ProjectPipelineBinding,
  ApprovalProjectRole,
  ApprovalRule,
  ProjectPipelineEvidenceRef,
  ProjectPipelineNodeWorkbench,
  ProjectPipelineJsonValue,
  ProjectPipelineSubjectVersion,
  ProjectPipelineWorkContext,
  ProjectPipelineOperationInput,
  ProjectPipelineOperationReceipt,
  ProjectPipelineCompletionReceipt,
  ProjectPipelinePolicyReceipt,
  ProjectPipelineAssistantInput,
  ProjectPipelineResourceClaim,
  ProjectPipelineResourceReservation,
  ProjectPipelineRuntimeInput,
  SopHandoffEnvelope,
  SopHandoffExecutionReceipt,
  SopHandoffEvent,
  XpertProjectViewSelection,
  ConversationResourceCard
} from '@xpert-ai/contracts'
import type { ProjectPipelineContext } from './capability'
import type { AgentInvocationResult } from '../agent/runtime/types'
export type { ProjectPipelineOperationReceipt } from '@xpert-ai/contracts'

/** Runtime adapters are registered separately from catalog declarations and resolved in the actor scope. */
export interface ProjectPipelineSubjectResolver {
  /** Definition versions whose individual nodes have subject-scoped workbench entries. */
  readonly nodeWorkbenches?: ReadonlyArray<
    ProjectPipelineNodeWorkbench & {
      definitionKey: string
      version: string
    }
  >
  /** Read subject-scoped configured identities and outcomes; never infer people from role names. */
  responsibilities?(
    context: ProjectPipelineContext,
    input: ProjectPipelineResponsibilityContext
  ): Promise<ProjectPipelineResponsibilities>
  /** Persist an authorized, revision-checked assignment with an idempotent receipt. This never approves or starts work. */
  configureParticipant?(
    context: ProjectPipelineContext,
    input: ProjectPipelineResponsibilityContext,
    change: ProjectPipelineParticipantUpdate
  ): Promise<void>
  /** Interpret the caller's business input and resolve the stable subject identity. */
  resolve(context: ProjectPipelineContext, input: ProjectPipelineJsonValue): Promise<ProjectPipelineSubjectVersion>
  /** False confirms obsolescence; an unavailable or unauthorized check must reject instead. */
  checkCurrent(context: ProjectPipelineContext, version: ProjectPipelineSubjectVersion): Promise<boolean>
  /** Read-only business entry for a saved subject. Reauthorize its Project and actor; never return a URL. */
  resolveEntry?(
    context: ProjectPipelineContext,
    objectKey: string,
    hostXpertId?: string,
    nodeTarget?: { executorXpertId?: string }
  ): Promise<XpertProjectViewSelection & { xpertId: string }>
}

/** Saved round scope supplied by the host, not by the configuring client. */
export interface ProjectPipelineResponsibilityContext {
  instanceId: string
  roundId: string
  subjects: ProjectPipelineSubjectVersion[]
  definition: ProjectPipelineDefinition
  binding: ProjectPipelineBinding | null
  historical: boolean
  closed: boolean
  canManage: boolean
}

/**
 * Resolves versioned evidence under the plugin's result schema. Object evidence may include
 * `summary` for a short assessment and `markdown` for a longer explanation. Both are Markdown strings.
 */
export interface ProjectPipelineEvidenceResolver {
  /** Reauthorize exact object and version; a stored reference is not a bearer credential. */
  read(context: ProjectPipelineContext, reference: ProjectPipelineEvidenceRef): Promise<ProjectPipelineJsonValue>
}
export interface ProjectPipelineValueSchema {
  /** Parse typed evidence content. The host converts failures to a safe diagnostic code. */
  parse(value: unknown): ProjectPipelineJsonValue
}

export interface ProjectPipelineOperationContext extends ProjectPipelineContext {
  work: ProjectPipelineWorkContext
  idempotencyKey: string
  inputs: { [port: string]: ProjectPipelineOperationInput }
  /** Persisted launch input; separate from trusted actor scope and binding parameters. */
  context: ProjectPipelineJsonValue
  parameters: { [key: string]: ProjectPipelineJsonValue }
  subjects: ProjectPipelineSubjectVersion[]
  /** Host-populated durable occupancy. Never an OS sandbox or a bearer permission. */
  resources?: ProjectPipelineResourceReservation
}

export interface ProjectPipelineResourceResolver {
  /** Read-only authorization/canonicalization of real identities. No allocation or external writes here.
   * Hash the canonical identity consistently across aliases/Projects/tenants; never trust a template lock key.
   * The executor must recheck its exact resource identity and enforce filesystem/process isolation itself. */
  resolve(context: ProjectPipelineOperationContext): Promise<ProjectPipelineResourceClaim[]>
}

export interface ProjectPipelineNodeHandler {
  /** The host persists the intent before execute. Domain writes must check the version/generation too. */
  execute(context: ProjectPipelineOperationContext): Promise<ProjectPipelineOperationReceipt>
  /** An unknown effect is inspected with the same idempotency key; it is not automatically replayed. */
  inspect(context: ProjectPipelineOperationContext, receiptKey?: string): Promise<ProjectPipelineOperationReceipt>
  cancel?(context: ProjectPipelineOperationContext, receiptKey: string): Promise<ProjectPipelineOperationReceipt>
}

/** Persists a newly requested handoff within the exact Pipeline work scope. */
export interface ProjectPipelineHandoffCreateAdapter {
  create(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope): Promise<SopHandoffEnvelope>
}

/** Delivers a handoff and observes the same idempotent target work when the result is uncertain. */
export interface ProjectPipelineHandoffDispatchAdapter {
  dispatch(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope): Promise<SopHandoffExecutionReceipt>
  inspect(
    context: ProjectPipelineOperationContext,
    envelope: SopHandoffEnvelope,
    receiptId?: string
  ): Promise<SopHandoffExecutionReceipt | null>
  cancel?(context: ProjectPipelineOperationContext, envelope: SopHandoffEnvelope): Promise<SopHandoffExecutionReceipt>
}

/** Records a target receipt and advances the platform-owned handoff lifecycle. */
export interface ProjectPipelineHandoffReceiptAdapter {
  record(
    context: ProjectPipelineOperationContext,
    envelope: SopHandoffEnvelope,
    receipt: SopHandoffExecutionReceipt
  ): Promise<SopHandoffEnvelope>
}

/** Host-owned storage boundary for the envelope, receipt and append-only lifecycle events. */
export interface ProjectPipelineHandoffPersistencePort {
  create(
    context: ProjectPipelineOperationContext,
    envelope: SopHandoffEnvelope
  ): Promise<{ envelope: SopHandoffEnvelope; created: boolean }>
  read(
    context: ProjectPipelineOperationContext,
    handoffId: string
  ): Promise<{
    envelope: SopHandoffEnvelope
    receipt: SopHandoffExecutionReceipt | null
    events: SopHandoffEvent[]
  } | null>
  record(
    context: ProjectPipelineOperationContext,
    envelope: SopHandoffEnvelope,
    receipt: SopHandoffExecutionReceipt
  ): Promise<{ envelope: SopHandoffEnvelope; events: SopHandoffEvent[] }>
}

/** The host binds the authorized published Assistant, Project and stable runtime IDs. */
export interface ProjectPipelineAssistantContext extends ProjectPipelineOperationContext {
  executor: {
    /** Persisted execution actor, independent of the business run owner. */
    userId?: string
    xpertId: string
    workspaceId: string
    publishedVersion: string
    executionId: string
    conversationId: string
  }
}
export interface ProjectPipelineAssistantOperation {
  /** Bounded domain prompt/context only; no actor, Project, model or executor overrides. */
  prepare(context: ProjectPipelineAssistantContext): Promise<ProjectPipelineAssistantInput>
  /** Read accepted domain outputs without starting or replaying work. Must be idempotent.
   * Null means required acceptance is absent; uncertain reads must throw. */
  collect(context: ProjectPipelineAssistantContext): Promise<Record<string, ProjectPipelineEvidenceRef> | null>
  /** Presentation of collected evidence; failure must not invalidate accepted work. */
  resourceCards?(
    context: ProjectPipelineAssistantContext,
    outputs: Record<string, ProjectPipelineEvidenceRef>
  ): Promise<ConversationResourceCard[]>
  /** Reconcile completed domain evidence for authorized recovery, without new execution or business approvals. */
  reconcile?(context: ProjectPipelineAssistantContext): Promise<Record<string, ProjectPipelineEvidenceRef> | null>
}

export interface ProjectPipelineRuntimeContext extends ProjectPipelineOperationContext {
  executor: { bindingId: string; provider: string; revision: string; reference: string; invocationId: string }
}
export interface ProjectPipelineRuntimeOperation {
  /** Bounded domain input only; the host selects and pins identity, target and invocation ID. */
  prepare(context: ProjectPipelineRuntimeContext): Promise<ProjectPipelineRuntimeInput>
  /** Persist typed domain evidence only after the Runtime reports success. Must be idempotent. */
  collect(
    context: ProjectPipelineRuntimeContext,
    result: AgentInvocationResult
  ): Promise<Record<string, ProjectPipelineEvidenceRef>>
}

export interface ProjectPipelineCompletionEvaluator {
  evaluate(
    context: ProjectPipelineOperationContext,
    receipt: ProjectPipelineOperationReceipt
  ): Promise<ProjectPipelineCompletionReceipt>
}

export interface ProjectPipelinePolicyEvaluator {
  /** Pure evaluation: reevaluation after a lost worker must not perform a business write. */
  evaluate(context: ProjectPipelineOperationContext): Promise<ProjectPipelinePolicyReceipt>
  /** Project role bounds for notifications and explicit assignments. A match alone grants no decision authority. */
  decisionRecipientRoles?(
    candidateSelectionKey: string,
    approval?: ApprovalRule
  ): readonly ProjectPipelineDecisionRecipientRole[]
  /** Required for human gates. Reauthorize the candidate selector and validate this exact decision. */
  authorizeDecision?(
    context: ProjectPipelineOperationContext,
    input: {
      /** Frozen assignment subject to host membership checks for this decision. */
      approval?: ApprovalRule
      candidateSelectionKey: string
      outcome: string
      evidence: ProjectPipelineEvidenceRef[]
    }
  ): Promise<boolean>
}

/** Project role scope of the policy’s eligible human recipients. */
export type ProjectPipelineDecisionRecipientRole = ApprovalProjectRole

/** A definitive output contract rejection, independent of the executor's settled outcome. */
export interface ProjectPipelineOutputRejection {
  kind: 'pipeline_output_rejected'
  /** Safe stable diagnostic; no private content or transport response. */
  code: string
}
/** Recognizes explicit output rejections across independently loaded plugin copies. */
export function isProjectPipelineOutputRejection(error: unknown): error is ProjectPipelineOutputRejection {
  return (
    typeof error === 'object' &&
    error !== null &&
    'kind' in error &&
    error.kind === 'pipeline_output_rejected' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(error.code)
  )
}
