import { z } from 'zod'

const pluginTemplateId = z.string().regex(/^[^\s:]+:[^\s]+$/)

export const pluginTemplateSummariesRequest = z
    .object({
        ids: z.array(pluginTemplateId)
    })
    .strict()

export type PluginTemplateSummariesRequest = z.output<typeof pluginTemplateSummariesRequest>
