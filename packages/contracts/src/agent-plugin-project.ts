import { z } from 'zod/v3'
import { projectPipelineKeySchema } from './ai/project-pipeline/primitives.schema'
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
/** A package resource may provide one path per locale while retaining string compatibility. */
export const agentPluginLocalizedFilePathSchema = z.union([
  agentPluginFilePathSchema,
  z
    .object({
      en_US: agentPluginFilePathSchema,
      zh_Hans: agentPluginFilePathSchema.optional(),
      zh_Hant: agentPluginFilePathSchema.optional()
    })
    .strict()
])
export type AgentPluginLocalizedFilePath = z.output<typeof agentPluginLocalizedFilePathSchema>
export function agentPluginFilePathVariants(value: AgentPluginLocalizedFilePath): string[] {
  return typeof value === 'string' ? [value] : Object.values(value)
}
const key = projectPipelineKeySchema
const text = z.union([
  z.string().min(1),
  z.object({ en_US: z.string().min(1), zh_Hans: z.string().optional(), zh_Hant: z.string().optional() }).strict()
])
/** Exact Artifact filename used for declared stage delivery; never a content classifier. */
export const agentProjectFileNameSchema = agentPluginFilePathSchema.refine(
  (name) => !name.includes('/'),
  'OUTPUT_FILE_NAME_REQUIRED'
)
export const agentProjectDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    title: text,
    /** Suggested authoring location; runtime input may reference any authorized Project file. */
    directory: agentPluginFilePathSchema.optional(),
    template: agentPluginFilePathSchema.optional()
  })
  .strict()

export const agentProjectStageSchema = z
  .object({
    instructions: agentPluginLocalizedFilePathSchema,
    /** Files required among the formally accepted task artifacts. */
    files: z
      .array(agentProjectFileNameSchema)
      .min(1)
      .max(20)
      .refine((files) => new Set(files).size === files.length, 'OUTPUT_FILES_DUPLICATE'),
    /** Require an independent execution review in the formal task acceptance receipt. */
    requireExecutionReview: z.boolean().default(false)
  })
  .strict()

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
    stages: z.record(key, agentProjectStageSchema)
  })
  .strict()

/** Import-time validated data, not a server registration and not a source of authorization. */
export interface AgentProjectApp {
  declaration: z.output<typeof agentProjectAppSchema>
  configuration: z.output<typeof projectPipelineConfigurationDeclarationSchema>
  form: z.output<typeof projectPipelineConfigurationFormSchema>
  document: z.output<typeof agentProjectDocumentSchema>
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
  approval: 'platform.file-stage-approval@1',
  completion: 'platform.file-stage-completion@1'
} as const
