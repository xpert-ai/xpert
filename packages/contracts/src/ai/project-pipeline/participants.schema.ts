import { z } from 'zod/v3'
import { projectPipelineKeySchema, projectPipelineParticipantKindSchema } from './primitives.schema'

// Explicit output models keep required fields stable for consumers with strictNullChecks,
// including declarations emitted by the host's non-strict contracts build.
export type ProjectPipelinePerson = {
  id: string
  name: string
  avatar?: { url?: string; background?: string; emoji?: { id: string; unified?: string } }
  available: boolean
  reason?: string
}
export type ProjectPipelineParticipant = {
  key: string
  roleKey: string
  label?: string
  sourceLabel?: string
  nodeKeys: string[]
  kind: z.output<typeof projectPipelineParticipantKindSchema>
  source: 'binding' | 'domain' | 'subject' | 'platform' | 'unrecorded'
  state: 'ready' | 'missing' | 'invalid' | 'pending_subject' | 'unknown' | 'unrecorded'
  participants: ProjectPipelinePerson[]
  issues: string[]
  requiredAt: 'before_start' | 'before_node' | 'optional'
  configuration?: {
    revision: string
    description?: string
    inheritLabel?: string
    scope: 'current_round' | 'domain'
    mode: 'inherit' | 'explicit'
    selectedIds: string[]
    choices: ProjectPipelinePerson[]
    multiple: boolean
    canEdit: boolean
  }
}
export type ProjectPipelineBusinessResult = {
  nodeKey: string
  status: 'positive' | 'negative' | 'neutral'
  label: string
  description?: string
  actor?: ProjectPipelinePerson
  at?: string
}
export type ProjectPipelineResponsibilities = {
  participants: ProjectPipelineParticipant[]
  results: ProjectPipelineBusinessResult[]
}
export type ProjectPipelineParticipantUpdate = {
  instanceId: string
  roundId: string
  key: string
  expectedRevision: string
  requestId: string
  mode: 'inherit' | 'explicit'
  userIds: string[]
  reason: string
}
const avatar = z.object({
  url: z.string().optional(),
  background: z.string().optional(),
  emoji: z.object({ id: z.string(), unified: z.string().optional() }).optional()
})
const person = z
  .object({
    id: z.string(),
    name: z.string(),
    avatar: avatar.optional(),
    available: z.boolean().default(true),
    reason: z.string().optional()
  })
  .strict()
  .transform(
    (value): ProjectPipelinePerson => ({
      id: value.id,
      name: value.name,
      available: value.available,
      reason: value.reason,
      avatar: value.avatar
        ? {
            url: value.avatar.url,
            background: value.avatar.background,
            emoji: value.avatar.emoji ? { id: value.avatar.emoji.id, unified: value.avatar.emoji.unified } : undefined
          }
        : undefined
    })
  )
export const projectPipelineParticipantSchema = z
  .object({
    key: projectPipelineKeySchema,
    roleKey: projectPipelineKeySchema,
    label: z.string().optional(),
    sourceLabel: z.string().optional(),
    nodeKeys: z.array(projectPipelineKeySchema),
    kind: projectPipelineParticipantKindSchema,
    source: z.enum(['binding', 'domain', 'subject', 'platform', 'unrecorded']),
    state: z.enum(['ready', 'missing', 'invalid', 'pending_subject', 'unknown', 'unrecorded']),
    participants: z.array(person),
    issues: z.array(z.string()),
    requiredAt: z.enum(['before_start', 'before_node', 'optional']),
    configuration: z
      .object({
        revision: z.string(),
        description: z.string().optional(),
        inheritLabel: z.string().optional(),
        scope: z.enum(['current_round', 'domain']),
        mode: z.enum(['inherit', 'explicit']),
        selectedIds: z.array(z.string().uuid()),
        choices: z.array(person),
        multiple: z.boolean(),
        canEdit: z.boolean()
      })
      .strict()
      .optional()
  })
  .strict()
  .transform(
    (value): ProjectPipelineParticipant => ({
      key: value.key,
      roleKey: value.roleKey,
      label: value.label,
      sourceLabel: value.sourceLabel,
      nodeKeys: value.nodeKeys,
      kind: value.kind,
      source: value.source,
      state: value.state,
      participants: value.participants,
      issues: value.issues,
      requiredAt: value.requiredAt,
      configuration: value.configuration
        ? {
            revision: value.configuration.revision,
            description: value.configuration.description,
            inheritLabel: value.configuration.inheritLabel,
            scope: value.configuration.scope,
            mode: value.configuration.mode,
            selectedIds: value.configuration.selectedIds,
            choices: value.configuration.choices,
            multiple: value.configuration.multiple,
            canEdit: value.configuration.canEdit
          }
        : undefined
    })
  )
export const projectPipelineBusinessResultSchema = z
  .object({
    nodeKey: projectPipelineKeySchema,
    status: z.enum(['positive', 'negative', 'neutral']),
    label: z.string(),
    description: z.string().optional(),
    actor: person.optional(),
    at: z.string().optional()
  })
  .strict()
  .transform(
    (value): ProjectPipelineBusinessResult => ({
      nodeKey: value.nodeKey,
      status: value.status,
      label: value.label,
      description: value.description,
      actor: value.actor,
      at: value.at
    })
  )
export const projectPipelineResponsibilitiesSchema = z
  .object({
    participants: z.array(projectPipelineParticipantSchema),
    results: z.array(projectPipelineBusinessResultSchema)
  })
  .strict()
  .transform((value): ProjectPipelineResponsibilities => ({ participants: value.participants, results: value.results }))
export const projectPipelineParticipantUpdateSchema = z
  .object({
    instanceId: z.string().uuid(),
    roundId: z.string().uuid(),
    key: projectPipelineKeySchema,
    expectedRevision: z.string().min(1).max(200),
    requestId: z.string().uuid(),
    mode: z.enum(['inherit', 'explicit']),
    userIds: z.array(z.string().uuid()).max(20),
    reason: z.string().trim().min(1).max(1000)
  })
  .strict()
  .superRefine((input, context) => {
    if (new Set(input.userIds).size !== input.userIds.length || (input.mode === 'inherit' && input.userIds.length))
      context.addIssue({ code: 'custom', message: 'INVALID_PARTICIPANT_SELECTION', path: ['userIds'] })
  })
  .transform(
    (value): ProjectPipelineParticipantUpdate => ({
      instanceId: value.instanceId,
      roundId: value.roundId,
      key: value.key,
      expectedRevision: value.expectedRevision,
      requestId: value.requestId,
      mode: value.mode,
      userIds: value.userIds,
      reason: value.reason
    })
  )
