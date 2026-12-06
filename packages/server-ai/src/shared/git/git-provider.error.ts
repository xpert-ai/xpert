import { HttpException } from '@nestjs/common'
import { t } from 'i18next'

const messages = {
    git_provider_not_supported: 'GitCapabilityUnavailable',
    git_provider_changed: 'GitProviderChanged',
    git_capability_not_supported: 'GitCapabilityUnavailable',
    git_repository_invalid: 'GitRepositoryInvalid',
    git_input_invalid: 'GitRepositoryInvalid',
    git_request_failed: 'GitRequestFailed',
    git_response_invalid: 'GitIntegrityFailure',
    git_commit_mismatch: 'GitIntegrityFailure',
    git_tree_truncated: 'GitIntegrityFailure',
    git_ancestry_limit: 'GitVerificationLimit',
    git_review_scan_limit: 'GitVerificationLimit',
    git_regular_blob_required: 'GitIntegrityFailure',
    git_file_limit: 'GitIntegrityFailure',
    git_blob_mismatch: 'GitIntegrityFailure',
    git_candidate_branch_changed: 'GitCandidateConflict',
    git_change_request_mismatch: 'GitCandidateConflict',
    git_reviewed_commit_not_merged: 'GitReviewNotMerged',
    git_source_not_on_published_branch: 'GitRevisionNotReachable'
} as const

/** Stable codes cross domain boundaries; remote bodies and credentials never enter errors. */
export class GitProviderError extends HttpException {
    constructor(
        readonly code: keyof typeof messages,
        status = 400,
        readonly remoteStatus?: number
    ) {
        super({ code, message: t(`server-ai:Error.${messages[code]}`) }, status)
    }
}
