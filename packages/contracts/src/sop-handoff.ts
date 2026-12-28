import { z } from 'zod/v3'

const sopHandoffKeySchema = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/)

/** Stable capability, schema and template references shared by the platform and plugins. */
export const sopHandoffRefSchema = z
  .string()
  .min(3)
  .max(240)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*@[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)

const sopHandoffRevisionSchema = z.union([z.string().min(1).max(200), z.number().int().nonnegative()])

/** Lifecycle states of a durable SOP Handoff work item. */
export const SOP_HANDOFF_STATUSES = [
  'requested', // The source created a work item that is ready for routing.
  'dispatched', // The platform delivered the work item to its target capability.
  'accepted', // The target capability took ownership of the work item.
  'in_progress', // The target capability started its domain work.
  'completed', // The target produced the contracted result and receipt.
  'blocked', // Progress requires a visible condition or missing input to be resolved.
  'failed', // The current attempt ended without a confirmed business result.
  'retrying', // The platform recorded a retry decision for a failed attempt.
  'rejected', // The target or approval policy refused the work item.
  'cancelled', // An authorized participant stopped the work item.
  'expired' // The work item passed its declared validity window.
] as const

export const sopHandoffStatusSchema = z.enum(SOP_HANDOFF_STATUSES)
export type SopHandoffStatus = z.output<typeof sopHandoffStatusSchema>

/** Terminal states cannot transition to another lifecycle state. */
export const SOP_HANDOFF_TERMINAL_STATUSES: readonly SopHandoffStatus[] = [
  'completed',
  'rejected',
  'cancelled',
  'expired'
]

export const sopHandoffScopeSchema = z
  .object({
    tenantId: sopHandoffKeySchema,
    organizationId: sopHandoffKeySchema.optional(),
    workspaceId: sopHandoffKeySchema.optional(),
    projectId: sopHandoffKeySchema.optional()
  })
  .strict()
export type SopHandoffScope = z.output<typeof sopHandoffScopeSchema>

export const sopHandoffDomainReferenceSchema = z
  .object({
    type: sopHandoffKeySchema,
    id: sopHandoffKeySchema,
    revision: sopHandoffRevisionSchema
  })
  .strict()
export type SopHandoffDomainReference = z.output<typeof sopHandoffDomainReferenceSchema>

export const sopHandoffEvidenceReferenceSchema = z
  .object({
    kind: sopHandoffKeySchema,
    ref: sopHandoffRefSchema,
    digest: z.string().min(1).max(200).optional()
  })
  .strict()
export type SopHandoffEvidenceReference = z.output<typeof sopHandoffEvidenceReferenceSchema>

export const sopHandoffApprovalSchema = z
  .object({
    decisionId: sopHandoffKeySchema,
    decision: z.enum(['approved', 'rejected']),
    actorRef: sopHandoffKeySchema,
    revision: sopHandoffRevisionSchema,
    decidedAt: z.string().datetime(),
    evidence: z.array(sopHandoffEvidenceReferenceSchema).max(100)
  })
  .strict()
export type SopHandoffApproval = z.output<typeof sopHandoffApprovalSchema>

export const sopHandoffSourceSchema = z
  .object({
    appKey: sopHandoffKeySchema,
    roleKey: sopHandoffKeySchema,
    reference: sopHandoffDomainReferenceSchema,
    revision: z.number().int().nonnegative()
  })
  .strict()

export const sopHandoffTargetSchema = z
  .object({
    appKey: sopHandoffKeySchema,
    roleKey: sopHandoffKeySchema,
    capabilityRef: sopHandoffRefSchema
  })
  .strict()

export const sopHandoffInputSchema = z
  .object({
    schemaRef: sopHandoffRefSchema,
    references: z.array(sopHandoffDomainReferenceSchema).max(100),
    evidence: z.array(sopHandoffEvidenceReferenceSchema).max(100)
  })
  .strict()

export const sopHandoffEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(1),
    handoffId: z.string().uuid(),
    correlationId: z.string().uuid(),
    causationId: z.string().uuid().optional(),
    idempotencyKey: sopHandoffKeySchema,
    scope: sopHandoffScopeSchema,
    templateRef: sopHandoffRefSchema,
    stepKey: sopHandoffKeySchema,
    source: sopHandoffSourceSchema,
    target: sopHandoffTargetSchema,
    input: sopHandoffInputSchema,
    approval: sopHandoffApprovalSchema.optional(),
    status: sopHandoffStatusSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    expiresAt: z.string().datetime().optional()
  })
  .strict()
export type SopHandoffEnvelope = z.output<typeof sopHandoffEnvelopeSchema>

export const SOP_HANDOFF_ACTIONS = [
  'accept', // The target claims responsibility for the work item.
  'execute', // The target performs its domain operation.
  'inspect', // The target reports a previously attempted outcome.
  'cancel' // The target acknowledges an authorized cancellation.
] as const
export const sopHandoffActionSchema = z.enum(SOP_HANDOFF_ACTIONS)
export type SopHandoffAction = z.output<typeof sopHandoffActionSchema>

export const sopHandoffDescriptorSchema = z
  .object({
    schemaVersion: z.literal(1),
    capabilityRef: sopHandoffRefSchema,
    inputSchemaRef: sopHandoffRefSchema,
    outputSchemaRef: sopHandoffRefSchema.optional(),
    actions: z
      .array(sopHandoffActionSchema)
      .min(1)
      .max(SOP_HANDOFF_ACTIONS.length)
      .refine((actions) => new Set(actions).size === actions.length, 'Duplicate Handoff actions')
  })
  .strict()
export type SopHandoffDescriptor = z.output<typeof sopHandoffDescriptorSchema>

const sopHandoffReceiptBase = {
  schemaVersion: z.literal(1),
  handoffId: z.string().uuid(),
  receiptId: z.string().uuid(),
  attempt: z.number().int().positive(),
  occurredAt: z.string().datetime()
}

export const sopHandoffExecutionReceiptSchema = z.discriminatedUnion('status', [
  z.object({ ...sopHandoffReceiptBase, status: z.literal('accepted') }).strict(),
  z
    .object({
      ...sopHandoffReceiptBase,
      status: z.literal('completed'),
      outputs: z.array(sopHandoffDomainReferenceSchema).max(100),
      evidence: z.array(sopHandoffEvidenceReferenceSchema).max(100),
      digest: z.string().min(1).max(200)
    })
    .strict(),
  z
    .object({
      ...sopHandoffReceiptBase,
      status: z.enum(['blocked', 'failed', 'retrying', 'rejected', 'cancelled', 'expired']),
      code: sopHandoffKeySchema,
      message: z.string().max(2000).optional()
    })
    .strict()
])
export type SopHandoffExecutionReceipt = z.output<typeof sopHandoffExecutionReceiptSchema>

export const sopHandoffEventSchema = z.discriminatedUnion('kind', [
  z
    .object({
      schemaVersion: z.literal(1),
      kind: z.literal('status_changed'),
      eventId: z.string().uuid(),
      handoffId: z.string().uuid(),
      correlationId: z.string().uuid(),
      sequence: z.number().int().positive(),
      from: sopHandoffStatusSchema.nullable(),
      to: sopHandoffStatusSchema,
      occurredAt: z.string().datetime(),
      reasonCode: sopHandoffKeySchema.optional(),
      receiptId: z.string().uuid().optional()
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(1),
      kind: z.literal('approval_recorded'),
      eventId: z.string().uuid(),
      handoffId: z.string().uuid(),
      correlationId: z.string().uuid(),
      sequence: z.number().int().positive(),
      approval: sopHandoffApprovalSchema,
      occurredAt: z.string().datetime()
    })
    .strict()
])
export type SopHandoffEvent = z.output<typeof sopHandoffEventSchema>

export const SOP_HANDOFF_TRANSITIONS: Readonly<Record<SopHandoffStatus, readonly SopHandoffStatus[]>> = {
  requested: ['dispatched', 'blocked', 'rejected', 'cancelled', 'expired'],
  dispatched: ['accepted', 'blocked', 'failed', 'rejected', 'cancelled', 'expired'],
  accepted: ['in_progress', 'blocked', 'failed', 'cancelled'],
  in_progress: ['completed', 'blocked', 'failed', 'cancelled'],
  completed: [],
  blocked: ['dispatched', 'cancelled', 'expired'],
  failed: ['retrying', 'cancelled'],
  retrying: ['dispatched', 'cancelled', 'expired'],
  rejected: [],
  cancelled: [],
  expired: []
}

export function canTransitionSopHandoffStatus(from: SopHandoffStatus, to: SopHandoffStatus): boolean {
  return SOP_HANDOFF_TRANSITIONS[from].includes(to)
}

export interface SopHandoffTransitionOptions {
  now?: string
}

export function transitionSopHandoffStatus(
  envelope: SopHandoffEnvelope,
  next: SopHandoffStatus,
  options: SopHandoffTransitionOptions = {}
): SopHandoffEnvelope {
  if (!canTransitionSopHandoffStatus(envelope.status, next)) {
    throw new Error(`SOP_HANDOFF_INVALID_TRANSITION:${envelope.status}->${next}`)
  }
  const updatedAt = z
    .string()
    .datetime()
    .parse(options.now ?? new Date().toISOString())
  return { ...envelope, status: next, updatedAt }
}

export function recordSopHandoffApproval(
  envelope: SopHandoffEnvelope,
  approval: SopHandoffApproval,
  options: SopHandoffTransitionOptions = {}
): SopHandoffEnvelope {
  const parsed = sopHandoffApprovalSchema.parse(approval)
  if (SOP_HANDOFF_TERMINAL_STATUSES.includes(envelope.status)) {
    throw new Error(`SOP_HANDOFF_APPROVAL_AFTER_TERMINAL:${envelope.status}`)
  }
  const withApproval = { ...envelope, approval: parsed }
  if (parsed.decision === 'rejected') return transitionSopHandoffStatus(withApproval, 'rejected', options)
  const updatedAt = z
    .string()
    .datetime()
    .parse(options.now ?? new Date().toISOString())
  return { ...withApproval, updatedAt }
}
