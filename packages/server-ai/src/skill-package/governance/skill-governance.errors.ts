import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { t } from 'i18next'

const errors = {
    skill_delivery_existing_round: [
        409,
        'This feedback already has a delivery round. Recover it or explicitly restart a failed Assistant attempt.'
    ],
    skill_file_not_found: [404, 'The declared skill file was not found.'],
    skill_file_too_large_for_tool: [400, 'The skill file exceeds the 128 KiB tool read limit.'],
    skill_text_file_required: [400, 'Only UTF-8 text skill files can be read by this tool.'],
    skill_delivery_phase_mismatch: [
        409,
        'This Assistant task cannot perform that action or change a different feedback request.'
    ],
    skill_delivery_work_inactive: [409, 'This skill delivery attempt is no longer active.'],
    skill_management_human_required: [403, 'Skill management requires an active authenticated human account.'],
    skill_published_version_not_found: [404, 'The requested version has no matching completed publication.'],
    skill_request_verification_complete: [409, 'This feedback already has a verification result.'],
    skill_already_adopted: [409, 'An adopted version cannot be deferred.'],
    skill_request_published_version_required: [
        409,
        'Adopt the published version linked to this feedback in its original Project.'
    ],
    skill_request_adoption_required: [409, 'Adopt the feedback version and refresh its revision before verifying.'],
    skill_verification_execution_required: [
        400,
        'Select your own successful execution that loaded this version after adoption.'
    ],
    skill_evaluator_unavailable: [
        400,
        'The independent sandbox evaluator is unavailable. Install its Action and configure a healthy compute runtime.'
    ],
    skill_evaluator_entrypoint_missing: [400, 'The evaluation entrypoint is absent from the immutable package.'],
    skill_evaluator_input_changed: [409, 'The stored evaluation package has changed.'],
    skill_evaluator_output_missing: [409, 'The sandbox job did not produce a completed evaluation output.'],
    skill_evaluator_output_changed: [409, 'The evaluation output does not match its recorded digest and size.'],
    skill_evaluator_output_invalid: [400, 'The sandbox evaluation output is invalid.'],
    skill_submit_request_conflict: [
        409,
        'This submission request ID was used for different input or by another actor.'
    ],
    skill_candidate_or_evaluation_not_ready: [
        409,
        'The candidate revision or independent evaluation suite is not ready.'
    ],
    skill_baseline_not_found: [409, 'The published skill baseline was not found.'],
    skill_delivery_candidate_required: [
        409,
        'This feedback delivery must reference the current candidate before submission.'
    ],
    skill_evolution_scope_mismatch: [403, 'The change is outside the current skill governance scope.'],
    skill_evolution_snapshot_mismatch: [
        409,
        'The change evidence does not match its immutable skill and evaluation snapshots.'
    ],
    skill_candidate_stale: [409, 'The skill candidate or baseline changed after submission.'],
    skill_independent_publication_required: [
        403,
        'An independent human reviewer other than the maintainer and submitter is required.'
    ],
    skill_assigned_reviewer_required: [403, 'This stage is assigned to a different reviewer.'],
    skill_approved_evaluation_required: [403, 'Publication requires an approved candidate with a passing evaluation.'],
    skill_merged_package_changed: [409, 'The merged skill package differs from the evaluated candidate.'],
    skill_publication_receipt_mismatch: [409, 'The published version does not match the approved skill candidate.'],

    skill_independent_evaluator_required: [
        403,
        'This operation requires an assigned evaluator other than the skill maintainer.'
    ],
    skill_evaluation_suite_too_large: [400, 'The evaluation suite exceeds the size limit.'],
    skill_suite_request_conflict: [
        409,
        'This evaluation request ID was already used with different input or by another evaluator.'
    ],
    skill_suite_changed: [409, 'The frozen evaluation suite no longer matches its recorded content.'],
    skill_candidate_file_limits: [400, 'Candidate files exceed the size limit or contain duplicate paths.'],
    skill_reviewer_cannot_author: [403, 'An independent reviewer cannot author this skill candidate.'],
    skill_author_request_conflict: [409, 'This authoring request ID was already used with different input.'],
    skill_draft_revision_conflict: [409, 'The skill draft has changed. Refresh before editing.'],
    skill_execution_not_owned: [403, 'Only your own skill execution can support this feedback.'],
    skill_execution_not_available: [404, 'The execution is unavailable in this Project.'],
    skill_read_evidence_required: [400, 'A successful native skill read from this execution is required.'],
    skill_execution_binding_mismatch: [400, 'The skill version does not match the recorded execution.'],
    skill_version_not_found: [404, 'The skill version was not found.'],
    skill_feedback_request_conflict: [409, 'This feedback request key was already used with different input.'],
    skill_request_not_found: [404, 'The skill feedback was not found.'],
    skill_triage_already_submitted: [409, 'This feedback is already linked to a submitted change.'],
    skill_triage_project_mismatch: [403, 'Triage must use the skill engineering Project.'],
    skill_request_revision_conflict: [409, 'The feedback has changed. Refresh before updating.'],
    skill_delivery_triage_already_started: [409, 'This delivery attempt has already advanced beyond editable triage.'],
    skill_request_already_linked: [409, 'The feedback is already linked to an active change.'],
    skill_request_triage_required: [400, 'Triage this feedback as a skill defect or capability gap first.'],
    skill_delivery_restart_required: [
        409,
        'Start an explicit new Assistant delivery attempt before preparing another candidate.'
    ],
    skill_pipeline_actor_required: [403, 'Skill delivery requires an authenticated actor.'],
    skill_pipeline_request_mismatch: [403, 'The feedback does not belong to this delivery subject.'],
    skill_pipeline_project_mismatch: [403, 'The delivery Project does not own this skill.'],
    skill_pipeline_target_mismatch: [403, 'The change does not target a skill package.'],
    skill_pipeline_candidate_changed: [409, 'The submitted snapshot does not match this delivery candidate.'],
    skill_pipeline_subject_changed: [409, 'The delivery subject has changed; this worker is stale.'],
    skill_pipeline_evidence_changed: [409, 'The delivery evidence no longer matches its recorded reference.'],
    skill_pipeline_evidence_required: [400, 'Delivery routing requires authoritative evidence.'],
    skill_request_invalid: [400, 'The skill request is invalid.'],
    skill_governance_identity_required: [403, 'An authenticated user and organization are required.'],
    managed_skill_not_found: [404, 'The managed skill was not found.'],
    skill_engineering_project_required: [400, 'Select a skill engineering Project.'],
    skill_project_already_bound: [409, 'The Project or repository path is already bound to a managed skill.'],
    skill_independent_reviewer_required: [400, 'Choose a reviewer other than the skill maintainer.'],
    skill_reviewer_project_membership_required: [
        400,
        'Every reviewer must have current access to the engineering Project.'
    ],
    skill_snapshot_identity_conflict: [409, 'The snapshot belongs to a different managed skill.'],
    skill_snapshot_not_found: [404, 'The skill snapshot was not found.'],
    skill_snapshot_manifest_mismatch: [409, 'The stored snapshot does not match its recorded manifest.'],
    skill_snapshot_reference_invalid: [400, 'The skill snapshot reference is invalid.']
} as const

export function skillGovernanceError(code: keyof typeof errors) {
    const [status, defaultValue] = errors[code]
    const response = { code, message: t(`server-ai:Error.${code}`, { defaultValue }) }
    switch (status) {
        case 403:
            return new ForbiddenException(response)
        case 404:
            return new NotFoundException(response)
        case 409:
            return new ConflictException(response)
        default:
            return new BadRequestException(response)
    }
}
