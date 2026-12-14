import { z } from 'zod/v3'

/**
 * User-visible Pipeline copy may remain a string for backwards compatibility,
 * or declare the supported locale variants. Machine keys and references stay
 * separate from this presentation text.
 */
export const projectPipelineLocaleMapSchema = (maxLength: number) => {
  const text = z.string().min(1).max(maxLength)
  return z.object({ en_US: text, zh_Hans: text.optional(), zh_Hant: text.optional() }).strict()
}

export const projectPipelineI18nTextSchema = (maxLength: number) =>
  z.union([z.string().min(1).max(maxLength), projectPipelineLocaleMapSchema(maxLength)])

/** Machine keys are independent of labels. Reserve mutation keys; record readers must still check own fields. */
export const projectPipelineKeySchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/)
  .refine((key) => !['__proto__', 'constructor', 'prototype'].includes(key), 'Reserved key')

export const projectPipelineRefSchema = z
  .string()
  .min(3)
  .max(240)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*@[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)

export type ProjectPipelineJsonValue =
  | string
  | number
  | boolean
  | null
  | ProjectPipelineJsonValue[]
  | { [key: string]: ProjectPipelineJsonValue }

function boundedJson(depth: number): z.ZodType<ProjectPipelineJsonValue> {
  const primitive = z.union([z.string().max(16384), z.number().finite(), z.boolean(), z.null()])
  if (depth === 0) return primitive
  const child = boundedJson(depth - 1)
  return z.union([
    primitive,
    z.array(child).max(1000),
    z
      .record(projectPipelineKeySchema, child)
      .refine((value) => Object.keys(value).length <= 256, 'Too many parameter fields')
  ])
}
export const projectPipelineJsonSchema = boundedJson(8)

export const projectPipelineParticipantKindSchema = z.enum(['assistant', 'runtime_binding', 'human', 'service'])
export const projectPipelineRoleSchema = z
  .object({
    key: projectPipelineKeySchema,
    allowedKinds: z.array(projectPipelineParticipantKindSchema).min(1).max(4)
  })
  .strict()
export const projectPipelineLaneSchema = z
  .object({
    key: projectPipelineKeySchema,
    roleKey: projectPipelineKeySchema,
    label: projectPipelineI18nTextSchema(240),
    order: z.number().int().nonnegative()
  })
  .strict()
/** Bundled presentation icons only; no executable content or external asset URLs. */
export const projectPipelineIconSchema = z.enum([
  'layers',
  'file-text',
  'folder-open',
  'list-checks',
  'search',
  'scan-search',
  'boxes',
  'package',
  'settings',
  'clipboard-check',
  'shield-check',
  'git-pull-request',
  'code',
  'test-tube',
  'git-merge',
  'calculator',
  'file-check',
  'truck'
])
export const projectPipelineStageSchema = z
  .object({
    key: projectPipelineKeySchema,
    label: projectPipelineI18nTextSchema(240),
    icon: projectPipelineIconSchema.optional(),
    order: z.number().int().nonnegative()
  })
  .strict()

export const projectPipelineOutputBindingSchema = z
  .object({
    from: z.literal('node_output'),
    nodeKey: projectPipelineKeySchema,
    port: projectPipelineKeySchema
  })
  .strict()

export const projectPipelineInputBindingSchema = z.discriminatedUnion('from', [
  z.object({ from: z.literal('subject') }).strict(),
  z.object({ from: z.literal('parameter'), key: projectPipelineKeySchema }).strict(),
  projectPipelineOutputBindingSchema,
  z
    .object({ from: z.literal('collection'), items: z.array(projectPipelineOutputBindingSchema).min(1).max(100) })
    .strict()
])

export const projectPipelineEdgeSchema = z
  .object({
    from: projectPipelineKeySchema,
    to: projectPipelineKeySchema,
    outcome: projectPipelineKeySchema.optional()
  })
  .strict()

export type ProjectPipelineInputBinding = z.output<typeof projectPipelineInputBindingSchema>
export type ProjectPipelineParticipantKind = z.output<typeof projectPipelineParticipantKindSchema>
