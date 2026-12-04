import {
    skillDeliveryFactSchema,
    projectPipelineJsonSchema,
    type EvolutionChange,
    type SkillDeliveryStage,
    type SkillDeliveryAttempt
} from '@xpert-ai/contracts'
import type { SkillImprovementRequest } from './skill-governance.entities'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'
export type DeliveryChange = Pick<
    EvolutionChange,
    'changeId' | 'status' | 'candidate' | 'evaluation' | 'approval' | 'receipt'
>
export type DeliveryRequest = Pick<
    SkillImprovementRequest,
    'id' | 'feedback' | 'triage' | 'adoptionChoice' | 'adoptedVersionId' | 'verification'
>
/** Publish, adopt and verify are distinct facts. Pending data never becomes positive evidence. */
export function skillDeliveryFact(
    subject: string,
    stage: SkillDeliveryStage,
    change: DeliveryChange | null,
    request: DeliveryRequest,
    attempt?: SkillDeliveryAttempt
) {
    const result = (factId: string, fact: object, outcome: 'proceed' | 'rework' | 'deferred' = 'proceed') =>
        skillDeliveryFactSchema.parse({
            subject,
            stage,
            factId,
            factHash: pipelineDigest(projectPipelineJsonSchema.parse(JSON.parse(JSON.stringify(fact)))),
            outcome
        })
    if (stage === 'feedback')
        return request.triage
            ? result(
                  request.id,
                  { feedback: request.feedback, triage: request.triage },
                  attempt?.mode === 'assistant' && !['skill_defect', 'capability_gap'].includes(request.triage.kind)
                      ? 'deferred'
                      : 'proceed'
              )
            : null
    if (stage === 'candidate' && attempt)
        return attempt.candidate ? result(attempt.candidate.snapshotId, attempt.candidate) : null
    if (!change) return null
    if (stage === 'candidate') return change.candidate ? result(change.changeId, change.candidate) : null
    if (stage === 'evaluation')
        return change.evaluation
            ? result(change.evaluation.runId, change.evaluation, change.evaluation.passed ? 'proceed' : 'rework')
            : null
    if (stage === 'review') {
        if (!change.approval) return null
        if (change.approval.decision === 'rejected')
            return result(change.approval.approvalId, change.approval, 'rework')
        // One approval record need not satisfy Evolution's full human gate.
        return ['approved', 'publishing', 'published'].includes(change.status)
            ? result(change.approval.approvalId, change.approval)
            : null
    }
    if (stage === 'publication')
        return change.status === 'published' && change.receipt ? result(change.receipt.receiptId, change.receipt) : null
    if (stage === 'adoption') {
        if (change.status !== 'published' || !change.receipt) return null
        if (request.adoptionChoice === 'defer') return result(request.id, { choice: 'defer' }, 'deferred')
        if (request.adoptionChoice !== 'adopt' || request.adoptedVersionId !== change.receipt.resource.resourceId)
            return null
        return result(request.id, { choice: request.adoptionChoice, versionId: request.adoptedVersionId })
    }
    if (
        change.status !== 'published' ||
        !change.receipt ||
        request.adoptionChoice !== 'adopt' ||
        request.adoptedVersionId !== change.receipt.resource.resourceId ||
        request.verification?.versionId !== change.receipt.resource.resourceId
    )
        return null
    return result(
        request.verification.executionId,
        request.verification,
        request.verification.verdict === 'confirmed' ? 'proceed' : 'rework'
    )
}
