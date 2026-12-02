import { z } from 'zod/v3'
export const skillPipelineRefs = {
  subject: 'skill_engineering.delivery-subject@1',
  schema: 'skill_engineering.delivery-fact@1',
  evidence: 'skill_engineering.delivery-evidence@1',
  route: 'skill_engineering.delivery-route@1',
  assistantTemplate: 'skill_engineering.assistant-delivery@1.0.0',
  triage: 'skill_engineering.assistant-triage@1',
  author: 'skill_engineering.assistant-author@1',
  evaluate: 'skill_engineering.evaluate-candidate@1'
} as const
export const skillDeliveryStageSchema = z.enum([
  'feedback',
  'candidate',
  'evaluation',
  'review',
  'publication',
  'adoption',
  'verification'
])
export type SkillDeliveryStage = z.infer<typeof skillDeliveryStageSchema>
export const skillDeliveryFactSchema = z
  .object({
    subject: z.string().max(500),
    stage: skillDeliveryStageSchema,
    outcome: z.enum(['proceed', 'rework', 'deferred']),
    factId: z.string().min(1).max(500),
    factHash: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
export const skillDeliveryStartSchema = z
  .object({
    skillId: z.string().uuid(),
    changeId: z
      .string()
      .regex(/^EVO-[a-f0-9-]{36}$/)
      .optional(),
    improvementRequestId: z
      .string()
      .uuid()
      .describe('ID of the linked user feedback returned by requests; never an author/submit idempotency key'),
    bindingId: z.string().uuid(),
    attemptRequestId: z
      .string()
      .uuid()
      .optional()
      .describe(
        'Explicitly start a new Assistant attempt after a rejected or failed change; reuse this UUID on retries. Omit for ordinary start/recovery.'
      )
  })
  .strict()
export type SkillDeliveryStart = z.infer<typeof skillDeliveryStartSchema>
