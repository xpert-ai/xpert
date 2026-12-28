import {
  recordSopHandoffApproval,
  sopHandoffDescriptorSchema,
  sopHandoffEnvelopeSchema,
  sopHandoffEventSchema,
  sopHandoffExecutionReceiptSchema,
  transitionSopHandoffStatus,
  type SopHandoffEnvelope
} from './sop-handoff'

const now = '2026-12-28T10:00:00.000Z'

function envelope(status: SopHandoffEnvelope['status'] = 'requested'): SopHandoffEnvelope {
  return {
    schemaVersion: 1,
    handoffId: '11111111-1111-4111-8111-111111111111',
    correlationId: '22222222-2222-4222-8222-222222222222',
    causationId: '33333333-3333-4333-8333-333333333333',
    idempotencyKey: 'quote-1-to-finance-1',
    scope: {
      tenantId: 'tenant-1',
      organizationId: 'org-1',
      workspaceId: 'workspace-1',
      projectId: 'project-1'
    },
    templateRef: 'erp.procurement-to-finance@1',
    stepKey: 'finance-posting-preview',
    source: {
      appKey: 'procurement',
      roleKey: 'buyer',
      reference: { type: 'quote-comparison', id: 'quote-1', revision: 7 },
      revision: 7
    },
    target: {
      appKey: 'finance',
      roleKey: 'accountant',
      capabilityRef: 'finance.posting-preview@1'
    },
    input: {
      schemaRef: 'erp.quote-comparison@1',
      references: [{ type: 'quote-comparison', id: 'quote-1', revision: 7 }],
      evidence: [{ kind: 'quote-evidence', ref: 'procurement.quote-evidence@1', digest: 'abc123' }]
    },
    status,
    createdAt: now,
    updatedAt: now,
    expiresAt: '2026-12-29T10:00:00.000Z'
  }
}

describe('SOP Handoff contracts', () => {
  it('parses a scoped envelope with typed references and evidence', () => {
    expect(sopHandoffEnvelopeSchema.parse(envelope())).toEqual(envelope())
    expect(() => sopHandoffEnvelopeSchema.parse({ ...envelope(), unexpected: true })).toThrow()
  })

  it('validates descriptor actions and stable capability references', () => {
    expect(
      sopHandoffDescriptorSchema.parse({
        schemaVersion: 1,
        capabilityRef: 'finance.posting-preview@1',
        inputSchemaRef: 'erp.quote-comparison@1',
        outputSchemaRef: 'finance.posting-preview-result@1',
        actions: ['accept', 'execute', 'inspect']
      })
    ).toBeDefined()
    expect(() =>
      sopHandoffDescriptorSchema.parse({
        schemaVersion: 1,
        capabilityRef: 'invalid-ref',
        inputSchemaRef: 'erp.quote-comparison@1',
        actions: ['accept']
      })
    ).toThrow()
    expect(() =>
      sopHandoffDescriptorSchema.parse({
        schemaVersion: 1,
        capabilityRef: 'finance.posting-preview@1',
        inputSchemaRef: 'erp.quote-comparison@1',
        actions: ['accept', 'accept']
      })
    ).toThrow('Duplicate Handoff actions')
  })

  it('allows only declared lifecycle transitions and returns a new envelope', () => {
    const dispatched = transitionSopHandoffStatus(envelope(), 'dispatched', { now })
    const accepted = transitionSopHandoffStatus(dispatched, 'accepted', { now })
    expect(accepted.status).toBe('accepted')
    expect(accepted.updatedAt).toBe(now)
    expect(envelope().status).toBe('requested')
    expect(() => transitionSopHandoffStatus(accepted, 'completed', { now })).toThrow(
      'SOP_HANDOFF_INVALID_TRANSITION:accepted->completed'
    )
  })

  it('supports failure recovery through retrying and dispatch', () => {
    const failed = transitionSopHandoffStatus(envelope('dispatched'), 'failed', { now })
    const retrying = transitionSopHandoffStatus(failed, 'retrying', { now })
    expect(transitionSopHandoffStatus(retrying, 'dispatched', { now }).status).toBe('dispatched')
  })

  it('keeps approval separate from acceptance and completion', () => {
    const approved = recordSopHandoffApproval(
      envelope(),
      {
        decisionId: 'approval-1',
        decision: 'approved',
        actorRef: 'user-1',
        revision: 3,
        decidedAt: now,
        evidence: [{ kind: 'approval-document', ref: 'approval.document@1' }]
      },
      { now }
    )
    expect(approved.approval?.decision).toBe('approved')
    expect(approved.status).toBe('requested')

    const rejected = recordSopHandoffApproval(
      envelope(),
      {
        decisionId: 'approval-2',
        decision: 'rejected',
        actorRef: 'user-1',
        revision: 4,
        decidedAt: now,
        evidence: []
      },
      { now }
    )
    expect(rejected.status).toBe('rejected')
    const approvedDecision = approved.approval
    if (!approvedDecision) throw new Error('Expected approval evidence')
    expect(() => recordSopHandoffApproval(rejected, approvedDecision)).toThrow(
      'SOP_HANDOFF_APPROVAL_AFTER_TERMINAL:rejected'
    )
  })

  it('validates status and approval events with the same correlation lineage', () => {
    expect(
      sopHandoffEventSchema.parse({
        schemaVersion: 1,
        kind: 'status_changed',
        eventId: '44444444-4444-4444-8444-444444444444',
        handoffId: envelope().handoffId,
        correlationId: envelope().correlationId,
        sequence: 1,
        from: null,
        to: 'requested',
        occurredAt: now
      })
    ).toBeDefined()
    expect(
      sopHandoffEventSchema.parse({
        schemaVersion: 1,
        kind: 'approval_recorded',
        eventId: '55555555-5555-4555-8555-555555555555',
        handoffId: envelope().handoffId,
        correlationId: envelope().correlationId,
        sequence: 2,
        approval: {
          decisionId: 'approval-1',
          decision: 'approved',
          actorRef: 'user-1',
          revision: 3,
          decidedAt: now,
          evidence: []
        },
        occurredAt: now
      })
    ).toBeDefined()
  })

  it('requires result evidence for completed receipts and codes for blocked outcomes', () => {
    expect(
      sopHandoffExecutionReceiptSchema.parse({
        schemaVersion: 1,
        status: 'completed',
        handoffId: envelope().handoffId,
        receiptId: '66666666-6666-4666-8666-666666666666',
        attempt: 1,
        occurredAt: now,
        outputs: [{ type: 'posting-preview', id: 'preview-1', revision: 'v1' }],
        evidence: [{ kind: 'posting-evidence', ref: 'finance.posting-evidence@1' }],
        digest: 'receipt-digest'
      })
    ).toBeDefined()
    expect(() =>
      sopHandoffExecutionReceiptSchema.parse({
        schemaVersion: 1,
        status: 'completed',
        handoffId: envelope().handoffId,
        receiptId: '66666666-6666-4666-8666-666666666666',
        attempt: 1,
        occurredAt: now,
        outputs: [],
        evidence: []
      })
    ).toThrow()
    expect(() =>
      sopHandoffExecutionReceiptSchema.parse({
        schemaVersion: 1,
        status: 'blocked',
        handoffId: envelope().handoffId,
        receiptId: '66666666-6666-4666-8666-666666666666',
        attempt: 1,
        occurredAt: now
      })
    ).toThrow()
  })
})
