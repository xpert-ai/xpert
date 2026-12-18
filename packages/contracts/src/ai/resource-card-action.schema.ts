import {
  isResourceCardActionId,
  parseResourceCardActionDeclaration,
  type ResourceCardActionRequest,
  type ResourceCardActionResult
} from '@xpert-ai/chatkit-types'
import { z } from 'zod/v3'

export const resourceCardActionDeclarationSchema = z.unknown().transform((value, ctx) => {
  const action = parseResourceCardActionDeclaration(value)
  if (action) return action
  ctx.addIssue({ code: 'custom', message: 'Invalid resource card action declaration' })
  return z.NEVER
})

const actionId = z.string().refine(isResourceCardActionId)
const revision = z.number().int().nonnegative().safe()
const key = z
  .string()
  .max(200)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/)
const reserved = new Set(['__proto__', 'constructor', 'prototype'])
const propertyName = z
  .string()
  .min(1)
  .max(160)
  .refine((value) => !reserved.has(value))

function validJson(value: unknown, depth: number): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (depth < 1 || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.length <= 1024 && value.every((item) => validJson(item, depth - 1))
  const proto = Object.getPrototypeOf(value)
  if (proto !== null && proto !== Object.prototype) return false
  const entries = Object.entries(value)
  return (
    entries.length <= 256 &&
    entries.every(([name, item]) => propertyName.safeParse(name).success && validJson(item, depth - 1))
  )
}

function jsonObject(bytes: number) {
  return z.custom<Record<string, unknown>>((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !validJson(value, 16)) return false
    const json = JSON.stringify(value)
    return json.length <= bytes && new TextEncoder().encode(json).length <= bytes
  }, 'Expected a bounded JSON object')
}

const envelope = { protocolVersion: z.literal(1), actionId, idempotencyKey: key }

/** Client identifiers constrain the lookup and confer no authority. */
export const resourceCardActionRequestSchema = z
  .object({
    ...envelope,
    cardId: z
      .string()
      .min(1)
      .max(2048)
      .refine((id) => id.trim() === id),
    messageId: key,
    groupId: key.optional(),
    assistantId: key.optional(),
    conversationId: key.optional(),
    expectedRevision: revision.optional(),
    requestId: key,
    input: jsonObject(32 * 1024),
    locale: z
      .string()
      .max(64)
      .regex(/^[a-zA-Z]{2,8}(?:[-_][a-zA-Z0-9]{1,8})*$/)
      .optional()
  })
  .strict()
  .refine(
    (request): request is ResourceCardActionRequest => !!(request.groupId || request.conversationId),
    'Missing message scope'
  )

export const resourceCardActionResultSchema = z
  .object({
    ...envelope,
    outcome: z.enum(['success', 'forbidden', 'invalid', 'stale', 'unknown']),
    messageKey: key,
    messageParams: z
      .record(propertyName, z.union([z.string().max(1024), z.number().finite(), z.boolean()]))
      .refine((params) => Object.keys(params).length <= 32)
      .optional(),
    data: jsonObject(128 * 1024).optional(),
    revision: revision.optional(),
    retryable: z.boolean()
  })
  .strict()
  .refine(
    (result): result is ResourceCardActionResult => result.outcome !== 'unknown' || !result.retryable,
    'An unknown outcome cannot be retried'
  )
