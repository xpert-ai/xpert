import { z } from 'zod'

const pluginTemplateId = z.string().regex(/^[^:]+:.+$/)

export const pluginTemplateSummariesQuery = z
    .object({
        id: z.union([pluginTemplateId.transform((id) => [id]), z.array(pluginTemplateId)]).default([])
    })
    .strict()

export type PluginTemplateSummariesQuery = z.output<typeof pluginTemplateSummariesQuery>
