import { Injectable } from '@nestjs/common'
import {
    gitChangeRequestSchema,
    gitCommitSchema,
    gitRepositoryPathSchema,
    type GitChangeRequest,
    type GitRepositoryCapabilities
} from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import {
    SkillSourceProviderRegistry,
    type ISkillSourceVersionControl,
    type GitRepositoryConnection,
    type GitCandidateInput
} from '@xpert-ai/plugin-sdk'
import { GitProviderError } from '../../shared/git/git-provider.error'

const candidateSchema = z
    .object({
        baseCommit: gitCommitSchema,
        branch: z
            .string()
            .max(200)
            .regex(/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/),
        message: z.string().min(1).max(2000),
        title: z.string().min(1).max(500),
        description: z.string().max(10000),
        files: z
            .array(
                z
                    .object({
                        path: gitRepositoryPathSchema,
                        content: z
                            .string()
                            .max(10 * 1024 * 1024)
                            .nullable()
                    })
                    .strict()
            )
            .min(1)
            .max(1000)
    })
    .strict()
    .refine(({ files }) => new Set(files.map((file) => file.path)).size === files.length)

@Injectable()
export class SkillSourceVersionControlService {
    constructor(private readonly sources: SkillSourceProviderRegistry) {}

    /** Use for availability filtering, never as a substitute for repository permissions. */
    capabilities(provider: string): Readonly<GitRepositoryCapabilities> {
        return this.supportedCapabilities(this.sources.findByName(provider)?.versionControl)
    }

    /** The connection must come from the caller's authorized host repository lookup. */
    async readRevision(connection: GitRepositoryConnection, commit: string) {
        if (!gitCommitSchema.safeParse(commit).success) throw new GitProviderError('git_input_invalid')
        const control = this.require(connection, ['readRevision'])
        const revision = await control.readRevision!(connection, commit)
        if (revision.commit !== commit) throw new GitProviderError('git_commit_mismatch')
        return {
            commit: revision.commit,
            readFile: async (path: string) => {
                // Never keep invoking a replaced/unloaded plugin through a previously returned reader.
                if (this.require(connection, ['readRevision']) !== control)
                    throw new GitProviderError('git_provider_changed', 409)
                if (!gitRepositoryPathSchema.safeParse(path).success) throw new GitProviderError('git_input_invalid')
                return revision.readFile(path)
            }
        }
    }

    /** Check all required capabilities before any candidate or review is written. */
    async prepareCandidate(connection: GitRepositoryConnection, input: GitCandidateInput) {
        if (!candidateSchema.safeParse(input).success) throw new GitProviderError('git_input_invalid')
        const provider = this.require(connection, ['readRevision', 'writeCandidate', 'changeRequests'])
        const result = await provider.prepareCandidate!(connection, input)
        this.checkReference(connection, result.changeRequest)
        if (!gitCommitSchema.safeParse(result.commit).success || result.branch !== input.branch)
            throw new GitProviderError('git_response_invalid')
        return result
    }

    /** Returns landed identity separately from the immutable head that was evaluated. */
    async resolveMergedRevision(
        connection: GitRepositoryConnection,
        reference: GitChangeRequest,
        reviewedCommit: string
    ) {
        this.checkReference(connection, reference)
        if (!gitCommitSchema.safeParse(reviewedCommit).success) throw new GitProviderError('git_input_invalid')
        const commit = await this.require(connection, ['changeRequests']).resolveMergedRevision!(
            connection,
            reference,
            reviewedCommit
        )
        if (!gitCommitSchema.safeParse(commit).success) throw new GitProviderError('git_response_invalid')
        return commit
    }

    /** Verify that the exact source remains reachable from the configured publication branch. */
    async assertReachable(connection: GitRepositoryConnection, commit: string) {
        if (!gitCommitSchema.safeParse(commit).success) throw new GitProviderError('git_input_invalid')
        await this.require(connection, ['publicationReachability']).assertReachable!(connection, commit)
    }

    private require(connection: GitRepositoryConnection, required: Array<keyof GitRepositoryCapabilities>) {
        const source = this.sources.findByName(connection.provider)
        if (!source) throw new GitProviderError('git_provider_not_supported')
        const control = source.versionControl
        const capabilities = this.supportedCapabilities(control)
        if (!control || control.kind !== 'git' || required.some((capability) => !capabilities[capability]))
            throw new GitProviderError('git_capability_not_supported')
        return control
    }

    private supportedCapabilities(control?: ISkillSourceVersionControl): GitRepositoryCapabilities {
        const git = control?.kind === 'git' ? control : undefined
        return {
            readRevision: git?.capabilities?.readRevision === true && typeof git.readRevision === 'function',
            writeCandidate: git?.capabilities?.writeCandidate === true && typeof git.prepareCandidate === 'function',
            changeRequests:
                git?.capabilities?.changeRequests === true && typeof git.resolveMergedRevision === 'function',
            publicationReachability:
                git?.capabilities?.publicationReachability === true && typeof git.assertReachable === 'function'
        }
    }

    private checkReference(connection: GitRepositoryConnection, reference: GitChangeRequest) {
        if (
            !gitChangeRequestSchema.safeParse(reference).success ||
            reference.provider !== connection.provider ||
            reference.repositoryId !== connection.id
        )
            throw new GitProviderError('git_change_request_mismatch', 409)
    }
}
