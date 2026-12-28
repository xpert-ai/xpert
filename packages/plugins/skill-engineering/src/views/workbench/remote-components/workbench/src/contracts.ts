import { z } from 'zod/v3'
import {
  managedSkillSummarySchema,
  managedSkillDetailSchema,
  skillEngineeringRequestSchema,
  skillRequestStatusSchema,
  skillRegistrationOptionsSchema
} from '@xpert-ai/contracts'
export const screenSchema = z.enum(['overview', 'requests', 'skill', 'setup'])
export type Screen = z.infer<typeof screenSchema>
const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), total: z.number(), page: z.number(), pageSize: z.number() })
export const stateSchema = z.discriminatedUnion('screen', [
  z.object({ screen: z.literal('setup'), options: skillRegistrationOptionsSchema.nullable() }),
  z.object({
    screen: z.literal('overview'),
    canRegister: z.boolean().default(false),
    catalog: page(managedSkillSummarySchema)
  }),
  z.object({
    screen: z.literal('requests'),
    feedbackOnly: z.boolean().default(false),
    requests: page(skillRequestStatusSchema)
  }),
  z.object({
    screen: z.literal('skill'),
    canRegister: z.boolean().default(false),
    skill: managedSkillDetailSchema,
    requests: page(skillEngineeringRequestSchema)
  })
])
export type ViewState = z.infer<typeof stateSchema>
