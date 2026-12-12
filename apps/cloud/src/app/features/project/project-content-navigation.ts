import { z } from 'zod'
import type { XpertViewQuery } from '@xpert-ai/contracts'

const scalar = z.union([z.string(), z.number().finite(), z.boolean(), z.null()])
export const contentNavigation = z.object({
  target: z.literal('workbench.view'),
  viewKey: z.string().min(1).max(200),
  selectionId: z.string().max(200).optional(),
  parameters: z.record(z.union([scalar, z.array(scalar)])).optional()
})
export const contentReference = z
  .object({
    resourceId: z.string().uuid(),
    providerKey: z.string().min(1).max(200).optional(),
    editorKey: z.string().min(1).max(200).optional(),
    blockId: z.string().max(160).optional()
  })
  .strict()
export type ProjectContentNavigation = z.infer<typeof contentNavigation>

export function contentQuery(selectionId: string | null, parameters: string | null): XpertViewQuery {
  const parsed = contentNavigation.parse({
    target: 'workbench.view',
    viewKey: 'route',
    ...(selectionId ? { selectionId } : {}),
    ...(parameters ? { parameters: JSON.parse(parameters) } : {})
  })
  return { selectionId: parsed.selectionId, parameters: parsed.parameters }
}
