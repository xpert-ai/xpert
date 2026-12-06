import { z } from 'zod/v3'

/** A portable Project classification with the ordinary platform-owned lifecycle. */
export const agentPluginProjectTypeSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_-]{0,99}$/),
    title: z.union([
      z.string().trim().min(1),
      z
        .object({ en_US: z.string().trim().min(1), zh_Hans: z.string().optional(), zh_Hant: z.string().optional() })
        .strict()
    ]),
    binding: z
      .object({ kind: z.literal('project') })
      .strict()
      .default({ kind: 'project' })
  })
  .strict()

export type AgentPluginProjectType = z.output<typeof agentPluginProjectTypeSchema>
