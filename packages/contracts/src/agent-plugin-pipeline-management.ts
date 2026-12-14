import { z } from 'zod/v3'
import {
  agentPipelineTemplateReferenceSchema,
  agentPipelineTemplateSchema,
  type AgentPipelineTemplateReference
} from './agent-plugin-pipeline'
import { agentPluginFilePathSchema } from './agent-plugin-project'
import {
  projectPipelineCatalogConfigureSchema,
  type ProjectPipelineCatalogConfigure
} from './ai/project-pipeline/configuration-form'

/** A published file resource version; availability is distinct from execution readiness. */
export interface PipelineTemplateVersion {
  packageId: string
  packageName: string
  reference: z.output<typeof agentPipelineTemplateReferenceSchema>
  declaration: z.output<typeof agentPipelineTemplateSchema>
  files: string[]
  source: {
    /** Imported from a Git repository. */
    kind:
      | 'git'
      /** Uploaded as a portable archive. */
      | 'zip'
      /** Published from an authorized project file workspace. */
      | 'workarea'
    /** The Git source is the configured platform catalog. */
    platformCatalog: boolean
    url?: string
    directory?: string
  }
  enabled: boolean
  current: boolean
  canManage: boolean
  activeBindingId: string
  createdAt: string
}
/** Only projects visible to the current actor are included. */
export interface PipelineTemplateProjects {
  projects: Array<{ id: string; name: string; canManage: boolean; assistants: Array<{ id: string; name: string }> }>
  usages: Array<{
    projectId: string
    bindingId: string
    reference: z.output<typeof agentPipelineTemplateReferenceSchema>
  }>
}
export const pipelineTemplateFileInput = z
  .object({
    reference: agentPipelineTemplateReferenceSchema,
    path: agentPluginFilePathSchema
  })
  .strict()
export const pipelineTemplateCopyInput = z
  .object({
    reference: agentPipelineTemplateReferenceSchema,
    projectId: z.string().uuid(),
    xpertId: z.string().uuid(),
    directory: agentPluginFilePathSchema
  })
  .strict()
/** A validated configuration paired with an optional immutable file resource. */
export interface PipelineTemplateConfigure {
  configuration: ProjectPipelineCatalogConfigure
  reference?: AgentPipelineTemplateReference
}
export const pipelineTemplateConfigureInput = z
  .object({
    reference: agentPipelineTemplateReferenceSchema.optional()
  })
  .passthrough()
  .transform<PipelineTemplateConfigure>(({ reference, ...values }, context) => {
    const configuration = projectPipelineCatalogConfigureSchema.safeParse(values)
    if (!configuration.success) {
      for (const issue of configuration.error.issues) context.addIssue(issue)
      return z.NEVER
    }
    return { configuration: configuration.data, reference }
  })
