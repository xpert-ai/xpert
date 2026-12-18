/** @jest-environment node */
import {
  parseResourceCardActions,
  resourceCardActionDeclarationSchema,
  resourceCardActionId,
  resourceCardActionRequestSchema,
  resourceCardActionResultSchema,
  type ResourceCardActionDeclaration,
  type ResourceCardActionRequest,
  type ResourceCardActionResult
} from './resource-card-action'
import { createResourceCardContent, parseResourceCardContent } from './resource-card'

const actionId = resourceCardActionId('@example/ledger', 'review')
const declaration: ResourceCardActionDeclaration = {
  id: actionId,
  execution: 'server',
  target: 'resource-card',
  title: { en_US: 'Review' },
  inputSchema: { type: 'object', properties: { recipientId: { type: 'string' } } },
  confirmation: 'none',
  requiredScopes: ['group', 'message']
}
const request: ResourceCardActionRequest = {
  protocolVersion: 1,
  actionId,
  messageId: 'message',
  cardId: '["example","entry","object-1"]',
  groupId: 'group',
  assistantId: 'assistant',
  expectedRevision: 2,
  requestId: 'attempt-1',
  idempotencyKey: 'intent-1',
  input: { recipientId: 'colleague' },
  locale: 'en-US'
}
const result: ResourceCardActionResult = {
  protocolVersion: 1,
  actionId,
  outcome: 'success',
  messageKey: 'ResourceCard.ReviewPrepared',
  messageParams: { count: 1 },
  data: { text: 'authorized' },
  revision: 2,
  retryable: false,
  idempotencyKey: request.idempotencyKey
}

describe('Resource card action protocol', () => {
  it('keeps issuer and namespace explicit and distinct from platform actions', () => {
    expect(actionId).toBe('@example/ledger:resource-card.review')
    expect(resourceCardActionId(undefined, 'review')).toBe('resource-card.review')
    expect(() => resourceCardActionId('', 'review')).toThrow()
    expect(() => resourceCardActionId('owner:other', 'review')).toThrow()
  })

  it('preserves a complete offer on a message projection', () => {
    const card = createResourceCardContent({
      title: 'Entry',
      resource: { namespace: 'example', type: 'entry', id: 'object-1' },
      open: { target: 'workbench.view', viewKey: 'example__entry' },
      revision: request.expectedRevision,
      actions: [declaration]
    })
    expect(parseResourceCardContent(card)?.data).toMatchObject({ revision: 2, actions: [declaration] })
    expect(resourceCardActionDeclarationSchema.parse(declaration)).toEqual(declaration)
    expect(parseResourceCardActions([declaration, declaration])).toBeNull()
  })

  it.each([
    { id: 'review' },
    { title: 'Review' },
    { execution: 'client' },
    { target: 'widget' },
    { href: 'https://example.org' },
    { inputSchema: { $ref: 'https://example.org/schema' } },
    { requiredScopes: ['group', 'group'] },
    { requiredScopes: ['tenant'] },
    { confirmation: 'auto' }
  ])('rejects invalid action declarations %j', (patch) => {
    expect(resourceCardActionDeclarationSchema.safeParse({ ...declaration, ...patch }).success).toBe(false)
  })

  it('binds attempts and intents to an explicit message scope', () => {
    expect(resourceCardActionRequestSchema.parse(request)).toEqual(request)
    const personal = { ...request, groupId: undefined, conversationId: 'thread' }
    expect(resourceCardActionRequestSchema.parse(personal)).toEqual(personal)
  })

  it.each([
    { protocolVersion: 2 },
    { userId: 'forged' },
    { widgetId: 'widget' },
    { groupId: undefined },
    { messageId: '' },
    { cardId: ' ' },
    { actionId: 'group/card/review' },
    { requestId: '' },
    { idempotencyKey: '' },
    { expectedRevision: 0.5 },
    { expectedRevision: -1 },
    { expectedRevision: Number.MAX_SAFE_INTEGER + 1 },
    { input: ['not an object'] },
    { input: { nested: [{ constructor: 'polluted' }] } },
    { input: { n: Number.NaN } },
    { input: { nested: JSON.parse('{"__proto__":{"x":true}}') } }
  ])('rejects unscoped or malformed input %j', (patch) => {
    expect(resourceCardActionRequestSchema.safeParse({ ...request, ...patch }).success).toBe(false)
  })

  it('bounds encoded size and nesting before dispatch', () => {
    const nested = Array.from({ length: 24 }).reduce<object>((v) => ({ nested: v }), {})
    for (const input of [nested, { text: '€'.repeat(12000) }]) {
      expect(resourceCardActionRequestSchema.safeParse({ ...request, input }).success).toBe(false)
    }
  })

  it('rejects ambiguous receipts, raw diagnostics and retryable unknown outcomes', () => {
    expect(resourceCardActionResultSchema.parse(result)).toEqual(result)
    const unknown = { ...result, outcome: 'unknown' }
    expect(resourceCardActionResultSchema.parse(unknown)).toEqual(unknown)
    for (const patch of [
      { outcome: 'ok' },
      { retryable: true },
      { stack: 'secret' },
      { messageKey: 'Unlocalized message' },
      { messageParams: { value: {} } }
    ]) {
      expect(resourceCardActionResultSchema.safeParse({ ...unknown, ...patch }).success).toBe(false)
    }
  })
})
