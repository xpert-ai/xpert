import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { t } from 'i18next'

const errors = {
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
