// Invariants: no forced branch updates; retries reuse an identical tree and parent.
// A merged review must still name the evaluated head and configured target repository/branch.
import { Injectable } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { z } from 'zod/v3'
import { gitCommitSchema, gitRepositoryPathSchema, type GitChangeRequest } from '@xpert-ai/contracts'
import type {
    ISkillSourceVersionControl,
    GitRepositoryConnection,
    GitCandidateInput,
    GitRevision
} from '@xpert-ai/plugin-sdk'
import { GitProviderError } from './git-provider.error'

const optionsSchema = z.object({ url: z.string().url(), branch: z.string().min(1).default('main') })
const credentialsSchema = z.object({ token: z.string().optional() })
const objectSchema = z.object({ sha: gitCommitSchema })
const refSchema = z.object({ object: objectSchema })
const commitSchema = objectSchema.extend({ tree: objectSchema, parents: z.array(objectSchema) })
const treeSchema = z.object({
    truncated: z.boolean(),
    tree: z.array(
        z.object({
            path: z.string(),
            mode: z.string(),
            type: z.string(),
            sha: gitCommitSchema,
            size: z.number().int().nonnegative().optional()
        })
    )
})
const blobSchema = z.object({
    encoding: z.literal('base64'),
    content: z.string(),
    size: z.number().int().nonnegative()
})
const reviewRefSchema = objectSchema.extend({ ref: z.string(), repo: z.object({ full_name: z.string() }) })
const prSchema = z.object({
    number: z.number().int().positive(),
    html_url: z.string().url(),
    head: reviewRefSchema,
    base: reviewRefSchema,
    state: z.enum(['open', 'closed']),
    merged: z.boolean().optional(),
    merge_commit_sha: gitCommitSchema.nullable().optional()
})
const FILE_LIMIT = 10 * 1024 * 1024

@Injectable()
export class GithubGitClient implements ISkillSourceVersionControl {
    readonly kind = 'git'
    readonly capabilities = Object.freeze({
        readRevision: true,
        writeCandidate: true,
        changeRequests: true,
        publicationReachability: true
    })

    async readRevision(connection: GitRepositoryConnection, commit: string): Promise<GitRevision> {
        const client = this.client(connection)
        const { tree } = await this.tree(client, commit)
        return {
            commit,
            readFile: async (path) => {
                if (!gitRepositoryPathSchema.safeParse(path).success) throw new GitProviderError('git_input_invalid')
                const item = tree.tree.find((entry) => entry.path === path)
                if (!item || item.type !== 'blob' || !['100644', '100755'].includes(item.mode))
                    throw new GitProviderError('git_regular_blob_required')
                if ((item.size ?? 0) > FILE_LIMIT) throw new GitProviderError('git_file_limit')
                const blob = await client.request(`/git/blobs/${item.sha}`, blobSchema)
                const content = Buffer.from(blob.content.replace(/\s/g, ''), 'base64')
                if (
                    content.length !== blob.size ||
                    content.length > FILE_LIMIT ||
                    (item.size !== undefined && item.size !== content.length)
                )
                    throw new GitProviderError('git_file_limit')
                if (createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex') !== item.sha)
                    throw new GitProviderError('git_blob_mismatch')
                return { content, executable: item.mode === '100755' }
            }
        }
    }

    async prepareCandidate(connection: GitRepositoryConnection, input: GitCandidateInput) {
        const client = this.client(connection)
        const baseline = await this.tree(client, input.baseCommit)
        const entries = input.files.map((file) => {
            const prior = baseline.tree.tree.find((entry) => entry.path === file.path)
            if (prior && (prior.type !== 'blob' || !['100644', '100755'].includes(prior.mode)))
                throw new GitProviderError('git_regular_blob_required')
            return {
                path: file.path,
                mode: prior?.mode ?? '100644',
                type: 'blob',
                ...(file.content === null ? { sha: null } : { content: file.content })
            }
        })
        const tree = await client.request('/git/trees', objectSchema, {
            base_tree: baseline.commit.tree.sha,
            tree: entries
        })
        const commit = await client.request('/git/commits', objectSchema, {
            message: input.message,
            tree: tree.sha,
            parents: [input.baseCommit]
        })
        const refPath = `/git/ref/heads/${input.branch}`
        let ref: z.infer<typeof refSchema>
        try {
            ref = await client.request(refPath, refSchema)
        } catch (error) {
            if (!(error instanceof GitProviderError) || error.remoteStatus !== 404) throw error
            try {
                ref = await client.request('/git/refs', refSchema, {
                    ref: `refs/heads/${input.branch}`,
                    sha: commit.sha
                })
            } catch (error) {
                if (!(error instanceof GitProviderError) || ![409, 422].includes(error.remoteStatus)) throw error
                // A concurrent creator may have won. Re-read and apply the same ancestry check.
                ref = await client.request(refPath, refSchema)
            }
        }
        if (ref.object.sha !== commit.sha) {
            const existing = await client.request(`/git/commits/${ref.object.sha}`, commitSchema)
            if (
                existing.sha !== ref.object.sha ||
                existing.tree.sha !== tree.sha ||
                existing.parents.length !== 1 ||
                existing.parents[0].sha !== input.baseCommit
            )
                throw new GitProviderError('git_candidate_branch_changed', 409)
        }
        const reviews = await client.request(
            `/pulls?state=all&head=${encodeURIComponent(`${client.owner}:${input.branch}`)}&base=${encodeURIComponent(client.branch)}&per_page=100`,
            z.array(prSchema)
        )
        if (reviews.length > 1) throw new GitProviderError('git_change_request_mismatch', 409)
        // Read the full review before reusing it; list entries are not merge receipts.
        const review = reviews[0]
            ? await client.request(`/pulls/${reviews[0].number}`, prSchema)
            : await client.request('/pulls', prSchema, {
                  title: input.title,
                  head: input.branch,
                  base: client.branch,
                  body: input.description
              })
        this.verifyTarget(client, review)
        if (
            review.head.ref !== input.branch ||
            review.head.sha !== ref.object.sha ||
            (review.state === 'closed' && !review.merged)
        )
            throw new GitProviderError('git_candidate_branch_changed', 409)
        return {
            commit: ref.object.sha,
            branch: input.branch,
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
        // Only this adapter interprets externalId as a GitHub PR number.
        if (!/^[1-9]\d*$/.test(reference.externalId)) throw new GitProviderError('git_input_invalid')
        const client = this.client(connection)
        const review = await client.request(`/pulls/${reference.externalId}`, prSchema)
        this.verifyTarget(client, review)
        if (
            String(review.number) !== reference.externalId ||
            !review.merged ||
            !review.merge_commit_sha ||
            review.head.sha !== reviewedCommit
        )
            throw new GitProviderError('git_reviewed_commit_not_merged', 409)
        return review.merge_commit_sha
    }

    async assertReachable(connection: GitRepositoryConnection, commit: string) {
        const client = this.client(connection)
        const result = await client.request(
            `/compare/${commit}...${encodeURIComponent(client.branch)}`,
            z.object({ status: z.enum(['ahead', 'behind', 'diverged', 'identical']) })
        )
        if (!['ahead', 'identical'].includes(result.status))
            throw new GitProviderError('git_source_not_on_published_branch', 409)
    }

    private async tree(client: ReturnType<GithubGitClient['client']>, sha: string) {
        const commit = await client.request(`/git/commits/${sha}`, commitSchema)
        if (commit.sha !== sha) throw new GitProviderError('git_commit_mismatch')
        const tree = await client.request(`/git/trees/${commit.tree.sha}?recursive=1`, treeSchema)
        if (tree.truncated) throw new GitProviderError('git_tree_truncated')
        return { commit, tree }
    }

    private verifyTarget(client: ReturnType<GithubGitClient['client']>, review: z.infer<typeof prSchema>) {
        if (
            review.base.ref !== client.branch ||
            review.base.repo.full_name.toLowerCase() !== client.repository.toLowerCase() ||
            review.head.repo.full_name.toLowerCase() !== client.repository.toLowerCase()
        )
            throw new GitProviderError('git_change_request_mismatch', 409)
    }

    private client(connection: GitRepositoryConnection) {
        const options = optionsSchema.safeParse(connection.options)
        const credentials = credentialsSchema.safeParse(connection.credentials ?? {})
        if (!options.success || !credentials.success) throw new GitProviderError('git_repository_invalid')
        const url = new URL(options.data.url)
        const parts = url.pathname
            .replace(/\.git$/, '')
            .split('/')
            .filter(Boolean)
        if (
            url.protocol !== 'https:' ||
            url.hostname !== 'github.com' ||
            url.username ||
            url.password ||
            url.port ||
            url.search ||
            url.hash ||
            parts.length !== 2 ||
            parts.some((part) => !/^[\w.-]+$/.test(part) || ['.', '..'].includes(part))
        )
            throw new GitProviderError('git_repository_invalid')
        const base = `https://api.github.com/repos/${parts.join('/')}`
        return {
            branch: options.data.branch,
            owner: parts[0],
            repository: parts.join('/'),
            async request<T>(path: string, schema: z.ZodType<T>, body?: object): Promise<T> {
                let response: Response
                try {
                    response = await fetch(base + path, {
                        method: body ? 'POST' : 'GET',
                        redirect: 'error',
                        signal: AbortSignal.timeout(30000),
                        headers: {
                            Accept: 'application/vnd.github+json',
                            'X-GitHub-Api-Version': '2022-11-28',
                            'Content-Type': 'application/json',
                            'User-Agent': 'xpert-git',
                            ...(credentials.data.token ? { Authorization: `Bearer ${credentials.data.token}` } : {})
                        },
                        ...(body ? { body: JSON.stringify(body) } : {})
                    })
                } catch {
                    throw new GitProviderError('git_request_failed')
                }
                if (!response.ok) throw new GitProviderError('git_request_failed', 400, response.status)
                try {
                    return schema.parse(await response.json())
                } catch {
                    throw new GitProviderError('git_response_invalid')
                }
            }
        }
    }
}
