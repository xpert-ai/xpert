// Credentials stay bound to the configured origin, including self-hosted subpaths.
// Never follow API response URLs or redirects with the repository token.
import { createHash } from 'node:crypto'
import { z } from 'zod/v3'
import { gitCommitSchema, gitRepositoryPathSchema } from '@xpert-ai/contracts'
import type { GitRepositoryConnection } from '@xpert-ai/plugin-sdk'
import { GitProviderError } from './git-provider.error'

const optionsSchema = z.object({
    url: z.string().url(),
    branch: z
        .string()
        .trim()
        .transform((value) => value || undefined)
        .optional(),
    path: z.union([z.literal(''), gitRepositoryPathSchema]).default('')
})
const credentialsSchema = z.object({ token: z.string().optional() })
const objectSchema = z.object({ sha: gitCommitSchema })
export const giteaCommitSchema = objectSchema.extend({
    commit: z.object({ tree: objectSchema }),
    parents: z.array(objectSchema)
})
const entrySchema = z.object({
    path: gitRepositoryPathSchema,
    mode: z.string(),
    type: z.string(),
    sha: gitCommitSchema,
    size: z.number().int().nonnegative().optional()
})
const treeSchema = objectSchema.extend({
    page: z.number().int().positive(),
    total_count: z.number().int().nonnegative(),
    truncated: z.boolean(),
    tree: z.array(entrySchema)
})
export type GiteaTreeEntry = z.output<typeof entrySchema>
export const GITEA_FILE_LIMIT = 10 * 1024 * 1024
export const gitBlobSha = (content: Uint8Array) =>
    createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')

/** One authenticated repository session; constructed only from host-resolved configuration. */
export class GiteaApi {
    readonly repository: string
    readonly url: string
    readonly path: string
    private readonly base: string
    private readonly token?: string
    private readonly configuredBranch?: string

    constructor(connection: GitRepositoryConnection) {
        const options = optionsSchema.safeParse(connection.options)
        const credentials = credentialsSchema.safeParse(connection.credentials ?? {})
        if (!options.success || !credentials.success) throw new GitProviderError('git_repository_invalid')
        const url = new URL(options.data.url)
        const parts = url.pathname
            .replace(/\/$/, '')
            .replace(/\.git$/, '')
            .slice(1)
            .split('/')
        if (
            !['http:', 'https:'].includes(url.protocol) ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            parts.length < 2 ||
            parts.some((part) => !/^[\w.-]+$/.test(part) || ['.', '..', '.git'].includes(part))
        )
            throw new GitProviderError('git_repository_invalid')
        this.repository = parts.slice(-2).join('/')
        const prefix = parts
            .slice(0, -2)
            .map((part) => `/${part}`)
            .join('')
        this.base = `${url.origin}${prefix}/api/v1/repos/${this.repository}`
        this.url = `${url.origin}${prefix}/${this.repository}`
        this.path = options.data.path
        this.configuredBranch = options.data.branch
        this.token = credentials.data.token
    }

    async branch(): Promise<string> {
        return (
            this.configuredBranch ??
            (await this.request('', z.object({ default_branch: z.string().min(1) }))).default_branch
        )
    }

    async branchHead(branch: string): Promise<string> {
        return (
            await this.request(
                `/branches/${encodeURIComponent(branch)}`,
                z.object({ commit: z.object({ id: gitCommitSchema }) })
            )
        ).commit.id
    }

    async commit(sha: string) {
        if (!gitCommitSchema.safeParse(sha).success) throw new GitProviderError('git_input_invalid')
        const commit = await this.request(
            `/git/commits/${sha}?stat=false&files=false&verification=false`,
            giteaCommitSchema
        )
        if (commit.sha !== sha) throw new GitProviderError('git_commit_mismatch')
        return commit
    }

    /** Gitea paginates recursive trees: truncated means continue, never accept a partial tree. */
    async tree(sha: string): Promise<GiteaTreeEntry[]> {
        const entries: GiteaTreeEntry[] = []
        const seen = new Set<string>()
        let total: number | undefined
        for (let page = 1; page <= 100; page++) {
            const result = await this.request(`/git/trees/${sha}?recursive=true&per_page=1000&page=${page}`, treeSchema)
            if (result.sha !== sha || result.page !== page || (total !== undefined && total !== result.total_count))
                throw new GitProviderError('git_response_invalid')
            total = result.total_count
            if (total > 10000) throw new GitProviderError('git_file_limit')
            for (const entry of result.tree) {
                if (seen.has(entry.path)) throw new GitProviderError('git_response_invalid')
                seen.add(entry.path)
                entries.push(entry)
            }
            if (!result.truncated) {
                if (entries.length !== total) throw new GitProviderError('git_tree_truncated')
                return entries
            }
            if (!result.tree.length) break
        }
        throw new GitProviderError('git_tree_truncated')
    }

    async blob(entry: GiteaTreeEntry) {
        if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode))
            throw new GitProviderError('git_regular_blob_required')
        if ((entry.size ?? 0) > GITEA_FILE_LIMIT) throw new GitProviderError('git_file_limit')
        const blob = await this.request(
            `/git/blobs/${entry.sha}`,
            z.object({
                encoding: z.literal('base64'),
                content: z.string(),
                size: z.number().int().nonnegative()
            })
        )
        const content = Buffer.from(blob.content.replace(/\s/g, ''), 'base64')
        if (
            content.length !== blob.size ||
            content.length > GITEA_FILE_LIMIT ||
            (entry.size !== undefined && entry.size !== content.length)
        )
            throw new GitProviderError('git_file_limit')
        if (gitBlobSha(content) !== entry.sha) throw new GitProviderError('git_blob_mismatch')
        return { content, executable: entry.mode === '100755' }
    }

    async request<T>(path: string, schema: z.ZodType<T>, body?: object): Promise<T> {
        let response: Response
        try {
            response = await fetch(this.base + path, {
                method: body ? 'POST' : 'GET',
                redirect: 'error',
                signal: AbortSignal.timeout(30000),
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    ...(this.token ? { Authorization: `token ${this.token}` } : {})
                },
                ...(body ? { body: JSON.stringify(body) } : {})
            })
        } catch {
            throw new GitProviderError('git_request_failed')
        }
        if (!response.ok) throw new GitProviderError('git_request_failed', 502, response.status)
        try {
            const parsed = schema.safeParse(await response.json())
            if (parsed.success) return parsed.data
        } catch {
            /* Do not expose response bodies or validation payloads. */
        }
        throw new GitProviderError('git_response_invalid')
    }
}
