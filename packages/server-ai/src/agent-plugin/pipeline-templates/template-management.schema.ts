import { agentPluginPublicationInputSchema, pipelineTemplateCopyInput } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

export const pipelineTemplateTargetSchema = z
    .object({ projectId: z.string().uuid(), xpertId: z.string().uuid() })
    .strict()
export const pipelineTemplatePublishSchema = agentPluginPublicationInputSchema
    .merge(pipelineTemplateTargetSchema)
    .strict()
export const pipelineTemplateValidateSchema = pipelineTemplateTargetSchema
    .extend({ directory: pipelineTemplateCopyInput.shape.directory })
    .strict()
export const pipelineTemplateReceiptSchema = pipelineTemplateTargetSchema
    .extend({ requestId: z.string().uuid() })
    .strict()
