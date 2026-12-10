import { z } from 'zod/v3'
import {
  agentPluginFilePathSchema,
  agentProjectAppReferenceSchema,
  agentProjectStageSchema
} from './agent-plugin-project'
import { projectPipelineConfigurationDeclarationSchema } from './ai/project-pipeline/configuration-declaration.schema'
import { projectPipelineConfigurationFormSchema } from './ai/project-pipeline/configuration-form'
import { projectPipelineKeySchema, projectPipelineRefSchema } from './ai/project-pipeline/primitives.schema'
import { projectPipelineProjectTypesSchema } from './ai/project-pipeline/project-types'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const text = z.union([
  z.string().min(1).max(2000),
  z
    .object({
      en_US: z.string().min(1).max(2000),
      zh_Hans: z.string().max(2000).optional(),
      zh_Hant: z.string().max(2000).optional()
    })
    .strict()
])

/** Portable template metadata. Native Pipeline declarations own topology and routing. */
export const agentPipelineTemplateSchema = z
  .object({
    schemaVersion: z.literal(1),
    key: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(64),
    version: z
      .string()
      .max(80)
      .regex(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/),
    title: text,
    description: text.optional(),
    projectTypes: projectPipelineProjectTypesSchema,
    pipeline: agentPluginFilePathSchema,
    form: agentPluginFilePathSchema,
    /** Instructions and formal file acceptance requirements, keyed by native work node. */
    stages: z.record(projectPipelineKeySchema, agentProjectStageSchema).default({}),
    /** Optional installed package Skill used by file-stage executors. */
    skillKey: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(64)
      .optional(),
    /** Additional package files included in this template's immutable content. */
    resources: z.array(agentPluginFilePathSchema).max(1000).default([]),
    /** Stable installed capability references; declarations cannot register handlers. */
    dependencies: z.array(projectPipelineRefSchema).max(200).default([])
  })
  .strict()

/** Parsed package component. Digests and files are assigned by the importer. */
export interface AgentPipelineTemplate {
  declaration: z.output<typeof agentPipelineTemplateSchema>
  configuration: z.output<typeof projectPipelineConfigurationDeclarationSchema>
  form: z.output<typeof projectPipelineConfigurationFormSchema>
  contentDigest: string
  files: string[]
}

/** Exact managed template identity; possession is not an authorization grant. */
export const agentPipelineTemplateReferenceSchema = agentProjectAppReferenceSchema
  .extend({
    /** Independent Pipeline template component. */
    kind: z.literal('pipeline_template'),
    contentDigest: digest
  })
  .strict()
export type AgentPipelineTemplateReference = z.output<typeof agentPipelineTemplateReferenceSchema>

/** Relative directory within the caller's authorized runtime workarea. */
export const agentPluginPublicationInputSchema = z
  .object({
    directory: agentPluginFilePathSchema,
    requestId: z.string().uuid(),
    expectedDigest: digest.optional()
  })
  .strict()
export type AgentPluginPublicationInput = z.output<typeof agentPluginPublicationInputSchema>

/** Per-component diagnostics are separate from successful package storage. */
export const agentPluginAuthoringIssueSchema = z
  .object({
    code: z.string().min(1),
    path: z.array(z.union([z.string(), z.number()])),
    ref: z.string().optional(),
    message: z.string().optional()
  })
  .strict()
export type AgentPluginAuthoringIssue = z.output<typeof agentPluginAuthoringIssueSchema>

/** Durable publication result. Project binding and runtime readiness are separate operations. */
export const agentPluginPublicationReceiptSchema = z
  .object({
    requestId: z.string().uuid(),
    digest,
    /** Published means the validated package is installed in the stated scope. */
    status: z.literal('published'),
    packageId: z.string().uuid(),
    packageName: z.string().min(1),
    scope: z.object({ tenantId: z.string().uuid(), organizationId: z.string().uuid().nullable() }).strict(),
    reference: z.object({ bindingId: z.string().uuid(), version: z.string().min(1) }).strict(),
    templates: z.array(agentPipelineTemplateReferenceSchema),
    components: z.array(z.object({ key: z.string(), kind: z.string(), status: z.literal('published') }).strict()),
    /** Publication validates declarations and dependencies, without allocating executors. */
    runtimeReadiness: z.literal('not_checked')
  })
  .strict()
export type AgentPluginPublicationReceipt = z.output<typeof agentPluginPublicationReceiptSchema>

/** Stored publication progress. Pending can be reconciled through the same scoped request. */
export interface AgentPluginPublicationRecord {
  requestId: string
  requestDigest: string
  digest: string
  userId: string
  projectId: string
  xpertId: string
  directory: string
  /** Pending has no confirmed publication; published has an atomic durable receipt. */
  status: 'pending' | 'published'
  receipt: AgentPluginPublicationReceipt | null
}
