// Invariants: candidate branches are created once, never updated or force-pushed.
// Verify every leaf and the parent before exposing a PR; Gitea's contents API is not GitHub's Git database API.
import { Injectable } from '@nestjs/common'
import { z } from 'zod/v3'
import { gitCommitSchema, gitRepositoryPathSchema, type GitChangeRequest } from '@xpert-ai/contracts'
import type {
    ISkillSourceVersionControl,
    GitRepositoryConnection,
    GitCandidateInput,
    GitRevision
} from '@xpert-ai/plugin-sdk'
import { GiteaApi, GITEA_FILE_LIMIT, gitBlobSha, type GiteaTreeEntry } from './gitea-api'
import { GitProviderError } from './git-provider.error'

const reviewRefSchema = z.object({ sha: gitCommitSchema, ref: z.string(), repo: z.object({ full_name: z.string() }) })
const prSchema = z.object({
    number: z.number().int().positive(),
    html_url: z.string().url(),
    head: reviewRefSchema,
    base: reviewRefSchema,
    state: z.enum(['open', 'closed']),
    merged: z.boolean(),
    merge_commit_sha: z
        .union([gitCommitSchema, z.literal('')])
        .nullable()
        .optional()
})
type Review = z.output<typeof prSchema>
const isStatus = (error: unknown, statuses: number[]) =>
    error instanceof GitProviderError && statuses.includes(error.remoteStatus)
const mayHaveCompleted = (error: unknown) =>
    error instanceof GitProviderError &&
    error.code === 'git_request_failed' &&
    (error.remoteStatus === undefined || [409, 422].includes(error.remoteStatus) || error.remoteStatus >= 500)

@Injectable()
export class GiteaGitClient implements ISkillSourceVersionControl {
    readonly kind = 'git'
    readonly capabilities = Object.freeze({
        readRevision: true,
        writeCandidate: true,
        changeRequests: true,
        publicationReachability: true
    })

    /** Resolve a discovery/install branch once; all files then come from that immutable commit. */
    async inspect(connection: GitRepositoryConnection) {
        const api = new GiteaApi(connection)
        const branch = await api.branch()
        const commit = await api.branchHead(branch)
        return { api, branch, commit, entries: await api.tree((await api.commit(commit)).commit.tree.sha) }
    }

    async readRevision(connection: GitRepositoryConnection, commit: string): Promise<GitRevision> {
        const api = new GiteaApi(connection)
        const entries = await api.tree((await api.commit(commit)).commit.tree.sha)
        return {
            commit,
            readFile: async (path) => {
                if (!gitRepositoryPathSchema.safeParse(path).success) throw new GitProviderError('git_input_invalid')
                const entry = entries.find((item) => item.path === path)
                if (!entry) throw new GitProviderError('git_regular_blob_required')
                return api.blob(entry)
            }
        }
    }

    async prepareCandidate(connection: GitRepositoryConnection, input: GitCandidateInput) {
        if (input.branch.length > 95) throw new GitProviderError('git_input_invalid')
        const api = new GiteaApi(connection)
        const target = await api.branch()
        const baseline = await api.tree((await api.commit(input.baseCommit)).commit.tree.sha)
        const expected = new Map(baseline.filter((entry) => entry.type !== 'tree').map((entry) => [entry.path, entry]))
        const files = input.files.map((file) => {
            const prior = baseline.find((entry) => entry.path === file.path)
            if (prior && (prior.type !== 'blob' || !['100644', '100755'].includes(prior.mode)))
                throw new GitProviderError('git_regular_blob_required')
            const content = file.content === null ? null : Buffer.from(file.content)
            if (content && content.length > GITEA_FILE_LIMIT) throw new GitProviderError('git_file_limit')
            if (content === null) {
                if (!prior) throw new GitProviderError('git_input_invalid')
                expected.delete(file.path)
            } else {
                expected.set(file.path, {
                    path: file.path,
                    type: 'blob',
                    mode: prior?.mode ?? '100644',
                    sha: gitBlobSha(content)
                })
            }
            return {
                path: file.path,
                operation: content === null ? 'delete' : prior ? 'update' : 'create',
                ...(prior ? { sha: prior.sha } : {}),
                ...(content === null ? {} : { content: content.toString('base64') })
            }
        })
        const branch = input.branch
        // A private baseline ref permits old immutable commits even after the published branch advances.
        const seed = `${branch}-base`
        let head = await this.optionalBranch(api, branch)
        if (!head) {
            let seedHead = await this.optionalBranch(api, seed)
            if (!seedHead) {
                try {
                    await api.request('/branches', z.object({ name: z.string() }), {
                        new_branch_name: seed,
                        old_ref_name: input.baseCommit
                    })
                } catch (error) {
                    seedHead = await this.recoverBranch(api, seed, error)
                }
                seedHead ??= await api.branchHead(seed)
            }
            if (seedHead !== input.baseCommit) throw new GitProviderError('git_candidate_branch_changed', 409)
            try {
                const result = await api.request(
                    '/contents',
                    z.object({ commit: z.object({ sha: gitCommitSchema }) }),
                    {
                        branch: seed,
                        new_branch: branch,
                        message: input.message,
                        files
                    }
                )
                head = result.commit.sha
            } catch (error) {
                // Recover a completed concurrent creation, but never write into its branch.
                head = await this.recoverBranch(api, branch, error)
            }
        }
        const commit = await api.commit(head)
        const actual = await api.tree(commit.commit.tree.sha)
        if (
            commit.parents.length !== 1 ||
            commit.parents[0].sha !== input.baseCommit ||
            !this.sameLeaves(expected, actual)
        )
            throw new GitProviderError('git_candidate_branch_changed', 409)
        if ((await api.branchHead(branch)) !== head) throw new GitProviderError('git_candidate_branch_changed', 409)

        let review = await this.findReview(api, branch, target)
        if (!review) {
            try {
                review = await api.request('/pulls', prSchema, {
                    head: branch,
                    base: target,
                    title: input.title,
                    body: input.description
                })
            } catch (error) {
                if (!mayHaveCompleted(error)) throw error
                review = await this.findReview(api, branch, target)
                if (!review) throw error
            }
        }
        this.verifyTarget(api, review, target)
        if (review.head.ref !== branch || review.head.sha !== head || (review.state === 'closed' && !review.merged))
            throw new GitProviderError('git_candidate_branch_changed', 409)
        return {
            commit: head,
            branch,
            changeRequest: {
                provider: connection.provider,
                repositoryId: connection.id,
                externalId: String(review.number),
                displayId: `#${review.number}`,
                url: review.html_url
            }
        }
    }

    async resolveMergedRevision(
        connection: GitRepositoryConnection,
        reference: GitChangeRequest,
        reviewedCommit: string
    ) {
        if (!/^[1-9]\d*$/.test(reference.externalId)) throw new GitProviderError('git_input_invalid')
        const api = new GiteaApi(connection)
        const review = await api.request(`/pulls/${reference.externalId}`, prSchema)
        this.verifyTarget(api, review, await api.branch())
        if (
            String(review.number) !== reference.externalId ||
            !review.merged ||
            !review.merge_commit_sha ||
            review.head.sha !== reviewedCommit
        )
            throw new GitProviderError('git_reviewed_commit_not_merged', 409)
        return review.merge_commit_sha
    }

    /** Walk actual ancestry: Gitea compare responses have no GitHub-style reachability status. */
    async assertReachable(connection: GitRepositoryConnection, commit: string) {
        const api = new GiteaApi(connection)
        if (!gitCommitSchema.safeParse(commit).success) throw new GitProviderError('git_input_invalid')
        const pending = [await api.branchHead(await api.branch())]
        const visited = new Set<string>()
        while (pending.length && visited.size < 1000) {
            const sha = pending.shift()
            if (sha === commit) return
            if (visited.has(sha)) continue
            visited.add(sha)
            pending.push(
                ...(await api.commit(sha)).parents.map((parent) => parent.sha).filter((parent) => !visited.has(parent))
            )
        }
        if (pending.length) throw new GitProviderError('git_ancestry_limit', 409)
        throw new GitProviderError('git_source_not_on_published_branch', 409)
    }

    private sameLeaves(expected: Map<string, GiteaTreeEntry>, actual: GiteaTreeEntry[]) {
        const leaves = actual.filter((entry) => entry.type !== 'tree')
        return (
            leaves.length === expected.size &&
            leaves.every((entry) => {
                const prior = expected.get(entry.path)
                return prior?.sha === entry.sha && prior?.mode === entry.mode && prior?.type === entry.type
            })
        )
    }

    private async optionalBranch(api: GiteaApi, branch: string) {
        try {
            return await api.branchHead(branch)
        } catch (error) {
            if (!isStatus(error, [404])) throw error
            return undefined
        }
    }

    private async recoverBranch(api: GiteaApi, branch: string, error: unknown): Promise<string> {
        if (!mayHaveCompleted(error)) throw error
        // Gitea 1.24 can return 500 for a concurrent ref creation, before its branch index catches up.
        // Recover by bounded reads only; the caller still verifies the exact baseline/tree/parent.
        for (let attempt = 0; attempt < 5; attempt++) {
            if (attempt) await new Promise((resolve) => setTimeout(resolve, 100))
            const head = await this.optionalBranch(api, branch)
            if (head) return head
        }
        throw error
    }

    private verifyTarget(api: GiteaApi, review: Review, branch: string) {
        const url = new URL(review.html_url)
        if (
            review.base.ref !== branch ||
            review.base.repo.full_name.toLowerCase() !== api.repository.toLowerCase() ||
            review.head.repo.full_name.toLowerCase() !== api.repository.toLowerCase() ||
            url.origin !== new URL(api.url).origin ||
            url.username ||
            url.password
        )
            throw new GitProviderError('git_change_request_mismatch', 409)
    }

    private async findReview(api: GiteaApi, branch: string, target: string): Promise<Review | undefined> {
        let match: Review | undefined
        // Gitea has no head filter. Scan all pages, including closed PRs, to make retries idempotent.
        for (let page = 1; page <= 100; page++) {
            const reviews = await api.request(
                `/pulls?state=all&base_branch=${encodeURIComponent(target)}&limit=50&page=${page}`,
                z.array(prSchema)
            )
            for (const review of reviews) {
                if (
                    review.head.ref !== branch ||
                    review.head.repo.full_name.toLowerCase() !== api.repository.toLowerCase()
                )
                    continue
                if (match) throw new GitProviderError('git_change_request_mismatch', 409)
                match = review
            }
            // Do not infer the server's configured page size from the requested limit.
            if (!reviews.length) return match ? api.request(`/pulls/${match.number}`, prSchema) : undefined
        }
        throw new GitProviderError('git_review_scan_limit', 409)
    }
}
