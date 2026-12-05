import { z } from 'zod/v3'
import { projectPipelineJsonSchema, projectPipelineKeySchema } from './ai/project-pipeline/primitives.schema'
import { projectPipelineConfigurationDeclarationSchema } from './ai/project-pipeline/configuration-declaration.schema'
import { projectPipelineConfigurationFormSchema } from './ai/project-pipeline/configuration-form'

/** Files are package-relative. Real-path containment is additionally checked at import. */
export const agentPluginFilePathSchema = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (path) =>
      !path.startsWith('/') &&
      !path.includes('\\') &&
      !path.includes('\0') &&
      path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    'PACKAGE_RELATIVE_PATH_REQUIRED'
  )
const key = projectPipelineKeySchema
const text = z.union([
  z.string().min(1),
  z.object({ en_US: z.string().min(1), zh_Hans: z.string().optional(), zh_Hant: z.string().optional() }).strict()
])
const pointer = z
  .string()
  .max(500)
  .refine(
    (path) => path === '' || (path.startsWith('/') && path.split('/').every((part) => /^(?:[^~]|~[01])*$/.test(part))),
    'JSON_POINTER_REQUIRED'
  )
const operand = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('value'), value: projectPipelineJsonSchema }).strict(),
  z
    .object({
      kind: z.literal('select'),
      source: z.enum(['result', 'requirements', 'previous', 'receipts', 'files']),
      path: pointer
    })
    .strict()
])

const ruleCondition = { when: z.object({ left: operand, right: operand }).strict().optional() }

/** Deliberately finite: no JavaScript, shell, template evaluation, network or schema loaders. */
export const agentProjectRuleSchema = z.discriminatedUnion('op', [
  z
    .object({
      ...ruleCondition,
      op: z.literal('equal'),
      left: operand,
      right: operand,
      message: z.string().min(1).max(500)
    })
    .strict(),
  z
    .object({
      ...ruleCondition,
      op: z.literal('not_equal'),
      left: operand,
      right: operand,
      message: z.string().min(1).max(500)
    })
    .strict(),
  z
    .object({
      ...ruleCondition,
      op: z.literal('subset'),
      left: operand,
      right: operand,
      message: z.string().min(1).max(500)
    })
    .strict(),
  z
    .object({
      ...ruleCondition,
      op: z.literal('set_equal'),
      left: operand,
      right: operand,
      message: z.string().min(1).max(500)
    })
    .strict(),
  z
    .object({ ...ruleCondition, op: z.literal('unique'), values: operand, message: z.string().min(1).max(500) })
    .strict(),
  z
    .object({
      ...ruleCondition,
      op: z.literal('join_each'),
      prefix: operand,
      values: operand,
      expected: operand,
      separator: z.string().max(100),
      message: z.string().min(1).max(500)
    })
    .strict(),
  z
    .object({
      ...ruleCondition,
      op: z.literal('product'),
      values: z.array(operand).min(1).max(5),
      expected: operand,
      tolerance: z.number().finite().min(0).max(60).default(0),
      message: z.string().min(1).max(500)
    })
    .strict(),
  z
    .object({
      ...ruleCondition,
      op: z.literal('sum'),
      values: operand,
      expected: operand,
      tolerance: z.number().finite().min(0).max(60).default(0),
      message: z.string().min(1).max(500)
    })
    .strict()
])

export const agentProjectDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    title: text,
    directory: agentPluginFilePathSchema,
    template: agentPluginFilePathSchema,
    metadataSchema: agentPluginFilePathSchema,
    /** JSON Pointer into front matter; each item has a Project-relative path and optional purpose. */
    materialsPath: pointer.optional(),
    rules: z.array(agentProjectRuleSchema).max(30).default([]),
    maxBytes: z.number().int().min(1024).max(262144).default(65536)
  })
  .strict()

export const agentProjectStageSchema = z
  .object({
    instructions: agentPluginFilePathSchema,
    resultSchema: agentPluginFilePathSchema,
    rules: z.array(agentProjectRuleSchema).max(100).default([]),
    requiredFiles: z
      .array(
        z
          .object({
            role: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
            mimeType: z.string().min(1).max(120),
            extensions: z
              .array(z.string().regex(/^\.[a-z0-9]+(?:\.[a-z0-9]+)*$/))
              .max(10)
              .optional(),
            maxBytes: z.number().int().positive().max(10485760).optional(),
            contents: z.enum(['binary', 'json', 'requirements']),
            schema: agentPluginFilePathSchema.optional()
          })
          .strict()
          .refine((file) => (file.contents === 'json') === Boolean(file.schema), 'JSON_FILE_SCHEMA_REQUIRED')
      )
      .max(20)
      .default([]),
    /** A terminal review result may reject a candidate even when its task completed successfully. */
    verdictPath: pointer.optional(),
    successValue: z.string().max(100).optional()
  })
  .strict()
  .refine((stage) => Boolean(stage.verdictPath) === Boolean(stage.successValue), 'VERDICT_POLICY_INCOMPLETE')

export const agentProjectAppSchema = z
  .object({
    schemaVersion: z.literal(1),
    key,
    title: text,
    projectType: z.object({ key, title: text, binding: z.object({ kind: z.literal('project') }).strict() }).strict(),
    assistantTemplateKey: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    pipeline: agentPluginFilePathSchema,
    form: agentPluginFilePathSchema,
    document: agentPluginFilePathSchema,
    skillKey: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    stages: z.record(key, agentProjectStageSchema),
    delivery: z
      .object({
        title: text,
        candidateStage: key,
        reviewStage: key,
        primaryRole: key,
        posterRole: key.optional(),
        downloadRoles: z.array(key).max(20).default([])
      })
      .strict()
  })
  .strict()

/** Import-time validated data, not a server registration and not a source of authorization. */
export interface AgentProjectApp {
  declaration: z.output<typeof agentProjectAppSchema>
  configuration: z.output<typeof projectPipelineConfigurationDeclarationSchema>
  form: z.output<typeof projectPipelineConfigurationFormSchema>
  document: z.output<typeof agentProjectDocumentSchema>
  metadataSchema: { [key: string]: import('./core.model').JSONValue }
  resultSchemas: { [stage: string]: { [key: string]: import('./core.model').JSONValue } }
  receiptSchemas: { [path: string]: { [key: string]: import('./core.model').JSONValue } }
}

/** Resolved by the host; packages never choose installation ids or a digest. */
export const agentProjectAppReferenceSchema = z
  .object({
    bindingId: z.string().uuid(),
    version: z.string().min(1),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    key
  })
  .strict()
export type AgentProjectAppReference = z.output<typeof agentProjectAppReferenceSchema>

export const AGENT_PROJECT_ADAPTERS = {
  subject: 'platform.document-subject@1',
  subjectSchema: 'platform.document-subject-schema@1',
  operation: 'platform.file-stage@1',
  initialOperation: 'platform.file-stage-start@1',
  evidence: 'platform.file-stage-evidence@1',
  evidenceSchema: 'platform.file-stage-evidence-schema@1',
  completion: 'platform.file-stage-completion@1'
} as const

export const AGENT_PROJECT_PROVIDERS = {
  pipeline: 'AgentProjectPipelineMiddleware',
  documents: 'AgentProjectDocumentsMiddleware'
} as const
