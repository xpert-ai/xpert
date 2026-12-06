import { skillDeliveryFact, type DeliveryChange, type DeliveryRequest } from './skill-delivery-fact'
const subject = 'EVO-change/request'
const change: DeliveryChange = { changeId: 'EVO-change', status: 'approved' }
const request: DeliveryRequest = {
    id: 'request',
    feedback: {
        requestKey: 'case',
        projectId: 'project',
        skillId: 'skill',
        executionId: 'run-before',
        versionId: 'v1',
        summary: 'Duplicate count',
        expected: '93.33',
        actual: '92.5',
        share: 'summary_and_execution_reference'
    },
    triage: null,
    adoptionChoice: null,
    adoptedVersionId: null,
    verification: null
}
const published: DeliveryChange = {
    ...change,
    status: 'published',
    receipt: {
        receiptId: 'receipt',
        changeId: change.changeId,
        candidateHash: 'candidate',
        approvalId: 'approval',
        resource: { resourceId: 'v2', version: '2', hash: 'merged' },
        completedAt: '2026-11-29T00:00:00Z'
    }
}

it('never treats approval or publication as adoption or user confirmation', () => {
    expect(skillDeliveryFact(subject, 'evaluation', change, request)).toBeNull()
    expect(skillDeliveryFact(subject, 'publication', change, request)).toBeNull()
    expect(skillDeliveryFact(subject, 'publication', published, request)?.outcome).toBe('proceed')
    expect(skillDeliveryFact(subject, 'adoption', published, request)).toBeNull()
    expect(skillDeliveryFact(subject, 'verification', published, request)).toBeNull()
    expect(skillDeliveryFact(subject, 'adoption', published, { ...request, adoptedVersionId: 'v-other' })).toBeNull()
})
it('ends a deferred delivery without claiming adoption or verification', () => {
    const deferred = { ...request, adoptionChoice: 'defer' as const }
    expect(skillDeliveryFact(subject, 'adoption', published, deferred)?.outcome).toBe('deferred')
    expect(skillDeliveryFact(subject, 'verification', published, deferred)).toBeNull()
})
it('binds verification to the published version and reflects the actual user verdict', () => {
    const adopted: DeliveryRequest = {
        ...request,
        adoptionChoice: 'adopt',
        adoptedVersionId: 'v2',
        verification: {
            expectedRevision: 3,
            executionId: 'new-run',
            versionId: 'v2',
            verdict: 'confirmed',
            summary: '93.33'
        }
    }
    const confirmed = skillDeliveryFact(subject, 'verification', published, adopted)
    expect(confirmed?.outcome).toBe('proceed')
    const failed = skillDeliveryFact(subject, 'verification', published, {
        ...adopted,
        verification: { ...adopted.verification!, verdict: 'still_failing' }
    })
    expect(failed?.outcome).toBe('rework')
    expect(failed?.factHash).not.toBe(confirmed?.factHash)
    expect(skillDeliveryFact(subject, 'verification', published, { ...adopted, adoptedVersionId: 'v1' })).toBeNull()
    expect(
        skillDeliveryFact(subject, 'verification', published, {
            ...adopted,
            verification: { ...adopted.verification!, versionId: 'v1' }
        })
    ).toBeNull()
})
it('routes failed independent evaluation to rework and exposes no expected answers', () => {
    const evaluated: DeliveryChange = {
        ...change,
        evaluation: {
            runId: 'evaluation',
            candidateHash: 'candidate',
            baselineHash: 'baseline',
            evidenceHash: 'evidence',
            datasetVersion: '1',
            datasetHash: 'dataset',
            checks: [],
            readiness: [],
            passed: false,
            completedAt: '2026-11-29T00:00:00Z'
        }
    }
    const fact = skillDeliveryFact(subject, 'evaluation', evaluated, request)
    expect(fact?.outcome).toBe('rework')
    expect(Object.keys(fact!)).toEqual(['subject', 'stage', 'outcome', 'factId', 'factHash'])
})
it('waits for the complete Evolution human gate after a single approval', () => {
    const approval = {
        approvalId: 'approval',
        candidateId: change.changeId,
        candidateHash: 'candidate',
        evaluationRunId: 'evaluation',
        scope: { type: 'organization' as const, key: 'org' },
        decision: 'approved' as const,
        actorId: 'reviewer',
        actorRole: 'reviewer',
        reason: 'Reviewed',
        decidedAt: '2026-11-29T00:00:00Z'
    }
    expect(
        skillDeliveryFact(subject, 'review', { ...change, status: 'pending_approval', approval }, request)
    ).toBeNull()
    expect(skillDeliveryFact(subject, 'review', { ...change, status: 'approved', approval }, request)?.outcome).toBe(
        'proceed'
    )
})

it('retains the evidence hash when JSONB reorders nested feedback keys', () => {
    const triage = { expectedRevision: 1, kind: 'skill_defect' as const, summary: 'Fix counts' }
    const original = { ...request, triage }
    const reordered = {
        ...request,
        feedback: {
            share: request.feedback.share,
            actual: request.feedback.actual,
            expected: request.feedback.expected,
            summary: request.feedback.summary,
            versionId: request.feedback.versionId,
            executionId: request.feedback.executionId,
            skillId: request.feedback.skillId,
            projectId: request.feedback.projectId,
            requestKey: request.feedback.requestKey
        },
        triage: { summary: triage.summary, kind: triage.kind, expectedRevision: triage.expectedRevision }
    }
    expect(skillDeliveryFact(subject, 'feedback', null, reordered)).toEqual(
        skillDeliveryFact(subject, 'feedback', null, original)
    )
})
