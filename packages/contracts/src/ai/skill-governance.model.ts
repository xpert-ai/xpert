import { z } from 'zod/v3'
import { gitChangeRequestSchema, gitCommitSchema, gitRepositoryPathSchema } from '../git-repository.model'

/** Source revision, publication, Project adoption and verified outcome are separate facts. */
export const SKILL_EVOLUTION_TARGET = 'skills.package'
export const SKILL_ENGINEERING_MIDDLEWARE_NAME = 'SkillEngineering'
export const SKILL_FEEDBACK_MIDDLEWARE_NAME = 'SkillFeedback'
export const SKILL_ENGINEERING_PROJECT_TYPE = {
  applicationKey: '@xpert-ai/plugin-skill-engineering:skill_engineering',
  projectTypeKey: 'skill_engineering'
} as const

export const skillDigestSchema = z.string().regex(/^[a-f0-9]{64}$/)
export const skillCommitSchema = gitCommitSchema
export const skillPackagePathSchema = gitRepositoryPathSchema

export const skillGitSourceSchema = z
  .object({
    repositoryId: z.string().uuid(),
    commit: skillCommitSchema,
    skillPath: skillPackagePathSchema
  })
  .strict()

export const skillRuntimeDependencySchema = skillGitSourceSchema
  .extend({
    mountPath: skillPackagePathSchema,
    packageHash: skillDigestSchema
  })
  .strict()

/** Checked-in allowlist; private evaluation assets never become runtime files implicitly. */
export const skillSourceManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    runtimeFiles: z.array(skillPackagePathSchema).min(1).max(1000),
    dependencies: z.array(skillRuntimeDependencySchema).max(32).default([])
  })
  .strict()
  .superRefine((value, context) => {
    if (!value.runtimeFiles.includes('SKILL.md'))
      context.addIssue({ code: 'custom', message: 'SKILL.md must be included' })
    if (new Set(value.runtimeFiles).size !== value.runtimeFiles.length)
      context.addIssue({ code: 'custom', message: 'Duplicate runtime file' })
  })

export const skillSnapshotFileSchema = z
  .object({
    path: skillPackagePathSchema,
    sha256: skillDigestSchema,
    size: z
      .number()
      .int()
      .min(0)
      .max(10 * 1024 * 1024),
    executable: z.boolean()
  })
  .strict()

export const skillPackageSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    source: skillGitSourceSchema,
    files: z.array(skillSnapshotFileSchema).min(1).max(10000),
    dependencies: z.array(skillRuntimeDependencySchema).max(32),
    packageHash: skillDigestSchema
  })
  .strict()

export const skillVersionBindingSchema = z
  .object({
    skillId: z.string().uuid(),
    versionId: z.string().min(1).max(200),
    packageHash: skillDigestSchema,
    source: skillGitSourceSchema,
    adoptionId: z.string().uuid(),
    revision: z.number().int().positive()
  })
  .strict()

export const skillFeedbackInputSchema = z
  .object({
    requestKey: z.string().min(1).max(120),
    projectId: z.string().uuid(),
    skillId: z.string().uuid(),
    executionId: z.string().uuid(),
    versionId: z.string().min(1).max(200),
    summary: z.string().trim().min(1).max(1000),
    expected: z.string().trim().min(1).max(2000),
    actual: z.string().trim().min(1).max(2000),
    share: z.literal('summary_and_execution_reference')
  })
  .strict()

export const skillTriageSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    kind: z.enum(['skill_defect', 'capability_gap', 'data', 'permission', 'environment', 'insufficient_evidence']),
    summary: z.string().trim().min(1).max(2000),
    engineeringProjectId: z.string().uuid().optional(),
    deliveryBindingId: z.string().uuid().optional()
  })
  .strict()

export type SkillGitSource = z.infer<typeof skillGitSourceSchema>
export type SkillSourceManifest = z.infer<typeof skillSourceManifestSchema>
export type SkillPackageSnapshot = z.infer<typeof skillPackageSnapshotSchema>
export type SkillRuntimeDependency = z.infer<typeof skillRuntimeDependencySchema>
export type SkillVersionBinding = z.infer<typeof skillVersionBindingSchema>
export type SkillFeedbackInput = z.infer<typeof skillFeedbackInputSchema>
export type SkillTriageInput = z.infer<typeof skillTriageSchema>

export const registerManagedSkillSchema = z
  .object({
    engineeringProjectId: z.string().uuid(),
    source: skillGitSourceSchema,
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(2000),
    reviewerIds: z.array(z.string().uuid()).min(1).max(20)
  })
  .strict()

export const authorManagedSkillSchema = z
  .object({
    requestId: z.string().uuid(),
    improvementRequestIds: z
      .array(z.string().uuid())
      .max(100)
      .optional()
      .describe(
        'Feedback IDs addressed by this candidate; required to advance their delivery pipelines before evaluation.'
      ),
    expectedRevision: z.number().int().positive(),
    files: z
      .array(
        z
          .object({
            path: skillPackagePathSchema,
            content: z
              .string()
              .max(2 * 1024 * 1024)
              .nullable()
          })
          .strict()
      )
      .min(1)
      .max(1000)
  })
  .strict()

export const adoptManagedSkillSchema = z
  .object({
    requestId: z.string().uuid(),
    projectId: z.string().uuid(),
    versionId: z.string().min(1).max(200),
    expectedRevision: z.number().int().nonnegative()
  })
  .strict()

export type RegisterManagedSkill = z.infer<typeof registerManagedSkillSchema>
export type AuthorManagedSkill = z.infer<typeof authorManagedSkillSchema>
export type AdoptManagedSkill = z.infer<typeof adoptManagedSkillSchema>

const jsonDocument = z
  .string()
  .max(1024 * 1024)
  .refine((value) => {
    try {
      JSON.parse(value)
      return true
    } catch {
      return false
    }
  }, 'A JSON document is required')
/** Independent expected values stay in the evaluator store and never enter a Job payload. */
export const skillEvaluationSuiteSchema = z
  .object({
    requestId: z.string().uuid(),
    expectedRevision: z.number().int().positive(),
    interpreter: z.enum(['python3', 'node']),
    entrypoint: skillPackagePathSchema,
    cases: z
      .array(
        z
          .object({ key: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/), input: jsonDocument, expected: jsonDocument })
          .strict()
      )
      .min(1)
      .max(50)
  })
  .strict()
  .refine(
    (suite) => new Set(suite.cases.map((item) => item.key)).size === suite.cases.length,
    'Case keys must be unique'
  )
export const submitSkillChangeSchema = z
  .object({
    requestId: z.string().uuid(),
    expectedRevision: z.number().int().positive(),
    requestIds: z.array(z.string().uuid()).max(100).default([])
  })
  .strict()
export type SkillEvaluationSuiteInput = z.infer<typeof skillEvaluationSuiteSchema>
/** Public freeze receipt; test inputs and expected answers remain private to the evaluation store. */
export interface SkillEvaluationSuiteReceipt {
  id: string
  hash: string
  count: number
  evaluatorId: string
  /** Revision produced by this freeze, including when an older request is replayed. */
  revision: number
}
export type SubmitSkillChange = z.infer<typeof submitSkillChangeSchema>

export const skillAdoptionChoiceSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    choice: z.enum(['defer', 'adopt']),
    adoption: adoptManagedSkillSchema.optional()
  })
  .strict()
  .refine(
    (input) => (input.choice === 'adopt' ? !!input.adoption : !input.adoption),
    'An adoption payload is required only when adopting'
  )
export const skillVerificationSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    executionId: z.string().uuid(),
    versionId: z.string().min(1).max(200),
    verdict: z.enum(['confirmed', 'still_failing']),
    summary: z.string().trim().min(1).max(2000)
  })
  .strict()
export type SkillAdoptionChoiceInput = z.infer<typeof skillAdoptionChoiceSchema>
export type SkillVerificationInput = z.infer<typeof skillVerificationSchema>
export const skillRequestDeliveryHistorySchema = z
  .object({
    changeId: z.string(),
    triage: skillTriageSchema.nullable(),
    adoptionChoice: z.enum(['defer', 'adopt']).nullable(),
    adoptedVersionId: z.string().nullable(),
    verificationExecutionId: z.string().uuid().nullable(),
    verification: skillVerificationSchema.nullable()
  })
  .strict()
export type SkillRequestDeliveryHistory = z.infer<typeof skillRequestDeliveryHistorySchema>

const skillCandidateBaseSchema = z.object({
  snapshotId: z.string().uuid(),
  artifactHash: skillDigestSchema,
  source: skillGitSourceSchema,
  operationId: z.string().uuid().optional()
})
const skillCandidateSchema = skillCandidateBaseSchema.extend({ changeRequest: gitChangeRequestSchema }).strict()
/** Read old GitHub receipts at the persistence boundary; all new writes use changeRequest. */
export const skillDeliveryCandidateSchema = z
  .union([
    skillCandidateSchema,
    skillCandidateBaseSchema
      .extend({
        pullRequest: z.number().int().positive(),
        pullRequestUrl: z.string().url()
      })
      .strict()
      .transform(({ pullRequest, pullRequestUrl, ...candidate }) => ({
        ...candidate,
        changeRequest: {
          provider: 'github',
          repositoryId: candidate.source.repositoryId,
          externalId: String(pullRequest),
          displayId: `#${pullRequest}`,
          url: pullRequestUrl
        }
      }))
      .pipe(skillCandidateSchema)
  ])
  .refine(
    (candidate) => candidate.changeRequest.repositoryId === candidate.source.repositoryId,
    'The change request must belong to the source repository'
  )

/** Assistant rounds can start before triage; their candidate and Evolution link are write-once facts. */
export const skillDeliveryAttemptSchema = z
  .object({
    id: z.string().uuid(),
    bindingId: z.string().uuid(),
    mode: z.literal('assistant').optional(),
    triage: skillTriageSchema.nullable(),
    triageOperationId: z.string().uuid().optional(),
    responsibilities: z
      .object({
        review: z.string().uuid().nullable().optional(),
        publication: z.string().uuid().nullable().optional()
      })
      .strict()
      .optional(),
    candidate: skillDeliveryCandidateSchema.nullable(),
    changeId: z
      .string()
      .regex(/^EVO-[a-f0-9-]{36}$/)
      .nullable()
  })
  .strict()
export type SkillDeliveryAttempt = z.infer<typeof skillDeliveryAttemptSchema>

export const skillPageSchema = z
  .object({
    page: z.number().int().positive().default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
    search: z.string().max(200).default('')
  })
  .strict()
export type SkillPageInput = z.infer<typeof skillPageSchema>
export const managedSkillSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  engineeringProjectId: z.string().uuid(),
  maintainerId: z.string().uuid(),
  revision: z.number(),
  evaluationSuiteId: z.string().uuid().nullable().optional(),
  publishedVersionId: z.string().nullable(),
  source: skillGitSourceSchema,
  changeRequest: gitChangeRequestSchema.nullable().optional(),
  /** @deprecated Display-only compatibility for catalogs written before changeRequest. */
  pullRequestUrl: z.string().nullable().optional()
})
export const managedSkillDetailSchema = managedSkillSummarySchema.extend({
  packageHash: skillDigestSchema,
  files: z.array(skillSnapshotFileSchema),
  evaluationSuiteId: z.string().uuid().nullable(),
  deliveryBindings: z.array(z.object({ id: z.string().uuid(), title: z.string() })),
  permissions: z.object({ author: z.boolean(), triage: z.boolean(), freezeEvaluation: z.boolean() })
})
export const skillRequestSummarySchema = z.object({
  id: z.string().uuid(),
  skillId: z.string().uuid(),
  projectId: z.string().uuid(),
  revision: z.number(),
  summary: z.string(),
  triage: z.object({ kind: skillTriageSchema.shape.kind, summary: z.string() }).nullable(),
  adoptionChoice: z.enum(['defer', 'adopt']).nullable(),
  adoptedVersionId: z.string().nullable(),
  verificationExecutionId: z.string().uuid().nullable(),
  verification: skillVerificationSchema.nullable()
})
/** Engineering viewers may follow the linked authority record; daily users get only its safe status. */
export const skillEngineeringRequestSchema = skillRequestSummarySchema.extend({
  changeId: z.string().nullable(),
  expected: z.string(),
  actual: z.string()
})
export const skillRequestStatusSchema = skillRequestSummarySchema.extend({
  progress: z.string(),
  availableVersionId: z.string().nullable(),
  currentVersionId: z.string().nullable(),
  currentBindingRevision: z.number().int().nonnegative(),
  canAdopt: z.boolean()
})
export type ManagedSkillSummary = z.infer<typeof managedSkillSummarySchema>
export type ManagedSkillDetail = z.infer<typeof managedSkillDetailSchema>
export type SkillRequestSummary = z.infer<typeof skillRequestSummarySchema>
export type SkillRequestStatus = z.infer<typeof skillRequestStatusSchema>
export interface SkillPage<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export const managedSkillReadSchema = z.object({
  projectId: z.string().uuid(),
  skillId: z.string().uuid(),
  executionId: z.string().uuid(),
  versionId: z.string(),
  name: z.string(),
  loadedAt: z.string()
})
export type ManagedSkillRead = z.infer<typeof managedSkillReadSchema>

export const skillRegistrationOptionsSchema = z.object({
  project: z.object({ id: z.string().uuid(), name: z.string() }),
  existingSkillId: z.string().uuid().nullable(),
  repositories: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  reviewers: z.array(z.object({ id: z.string().uuid(), name: z.string() }))
})
export type SkillRegistrationOptions = z.infer<typeof skillRegistrationOptionsSchema>
