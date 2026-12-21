import { projectPipelineConfigurationPageSchema, projectPipelineI18nTextSchema } from '@xpert-ai/contracts'

// This view can show unavailable titles. It never receives their invalid configuration bodies.
export const bindingPage = projectPipelineConfigurationPageSchema.extend({
    unavailable: projectPipelineI18nTextSchema(240).array().default([])
})
