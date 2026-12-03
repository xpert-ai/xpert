import { createHash } from 'node:crypto'
import { GithubGitClient } from './github-git.client'
import { SkillSourceVersionControlService } from '../../skill-repository/version-control/skill-source-version-control.service'
import { skillSourceFixture, testSkillSource } from '../../skill-repository/version-control/skill-source.test-fixture'
import type { GitCandidateInput, GitRepositoryConnection } from '@xpert-ai/plugin-sdk'

const sha = (letter: string) => letter.repeat(40)
const connection: GitRepositoryConnection = {
    id: '17e5961d-51b2-413c-a83a-36d6247215f1',
    provider: 'github',
    options: { url: 'https://github.com/example/repo', branch: 'release' },
    credentials: { token: 'private-test-token' }
}
const input: GitCandidateInput = {
    baseCommit: sha('a'),
    branch: 'changes/test',
    message: 'Candidate',
    title: 'Improvement',
    description: 'Review this',
    files: [{ path: 'scripts/run.sh', content: '#!/bin/sh\necho fixed' }]
}
const reference = {
    provider: 'github',
    repositoryId: connection.id,
    externalId: '9',
    url: 'https://github.com/example/repo/pull/9'
}
const bytes = Buffer.from('#!/bin/sh\necho original')
const blobSha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
const originalFetch = global.fetch

describe('GitHub transport and exact provenance', () => {
    let service: SkillSourceVersionControlService
    let fixture: Awaited<ReturnType<typeof skillSourceFixture>>
    const calls: Array<{ path: string; body?: string; method?: string }> = []
    let parent: string, head: string, base: string, mode: string, comparison: string, blobContent: Buffer
    let truncated: boolean,
        missingRef: boolean,
        refCreationRace: boolean,
        refForbidden: boolean,
        noReview: boolean,
        closed: boolean
    let baselineSha: string
    let merged: boolean
    beforeEach(async () => {
        fixture = await skillSourceFixture()
        fixture.registry.upsert(testSkillSource('github', new GithubGitClient()))
        service = fixture.service
        calls.length = 0
        parent = input.baseCommit
        merged = true
        baselineSha = input.baseCommit
        head = sha('f')
        base = 'release'
        mode = '100755'
        comparison = 'ahead'
        blobContent = bytes
        truncated = missingRef = refCreationRace = refForbidden = noReview = closed = false
        global.fetch = jest.fn(async (url, init) => {
            const path = String(url).replace('https://api.github.com/repos/example/repo', '')
            calls.push({ path, body: typeof init?.body === 'string' ? init.body : undefined, method: init?.method })
            const review = {
                number: 9,
                html_url: reference.url,
                state: closed ? 'closed' : 'open',
                head: { sha: head, ref: input.branch, repo: { full_name: 'example/repo' } },
                base: { sha: sha('a'), ref: base, repo: { full_name: 'example/repo' } }
            }
            let value: object
            if (path === `/git/commits/${input.baseCommit}`)
                value = { sha: baselineSha, tree: { sha: sha('b') }, parents: [] }
            else if (path === `/git/trees/${sha('b')}?recursive=1`)
                value = {
                    truncated,
                    tree: [{ path: 'scripts/run.sh', type: 'blob', mode, sha: blobSha, size: bytes.length }]
                }
            else if (path === `/git/blobs/${blobSha}`)
                value = { encoding: 'base64', content: blobContent.toString('base64'), size: blobContent.length }
            else if (path === '/git/trees') value = { sha: sha('d') }
            else if (path === '/git/commits') value = { sha: sha('e') }
            else if (path === `/git/ref/heads/${input.branch}`) {
                if (refForbidden) return new Response('private provider error', { status: 403 })
                if (missingRef) {
                    missingRef = false
                    return new Response('{}', { status: 404 })
                }
                value = { object: { sha: sha('f') } }
            } else if (path === '/git/refs') {
                if (refCreationRace) return new Response('{}', { status: 422 })
                head = sha('e')
                value = { object: { sha: sha('e') } }
            } else if (path === `/git/commits/${sha('f')}`)
                value = { sha: sha('f'), tree: { sha: sha('d') }, parents: [{ sha: parent }] }
            else if (path.startsWith('/pulls?')) value = noReview ? [] : [review]
            else if (path === '/pulls') value = review
            else if (path === '/pulls/9') value = { ...review, merged, merge_commit_sha: sha('b') }
            else if (path.startsWith('/compare/')) value = { status: comparison }
            else throw new Error(`Unexpected request: ${path}`)
            return new Response(JSON.stringify(value), { status: 200 })
        })
    })
    afterEach(async () => {
        global.fetch = originalFetch
        await fixture.module.close()
        jest.restoreAllMocks()
    })

    it('reads a verified blob and preserves executable mode from the exact commit', async () => {
        const revision = await service.readRevision(connection, input.baseCommit)
        expect(await revision.readFile('scripts/run.sh')).toEqual({ content: bytes, executable: true })
    })

    it('preserves executable edits and reuses a retry with identical tree and parent', async () => {
        const result = await service.prepareCandidate(connection, input)
        expect(result).toEqual({
            commit: sha('f'),
            branch: input.branch,
            changeRequest: { ...reference, displayId: '#9' }
        })
        expect(JSON.parse(calls.find((call) => call.path === '/git/trees')!.body!)).toMatchObject({
            tree: [{ path: 'scripts/run.sh', mode: '100755' }]
        })
        expect(calls.some((call) => call.path === '/git/refs' || call.method === 'PATCH')).toBe(false)
    })

    it('creates a candidate ref and review only when they do not exist', async () => {
        missingRef = noReview = true
        expect((await service.prepareCandidate(connection, input)).commit).toBe(sha('e'))
        expect(JSON.parse(calls.find((call) => call.path === '/pulls')!.body!)).toMatchObject({
            head: input.branch,
            base: 'release',
            body: input.description
        })
    })

    it('recovers a concurrent ref creator only after verifying its tree and parent', async () => {
        missingRef = refCreationRace = true
        expect((await service.prepareCandidate(connection, input)).commit).toBe(sha('f'))
        expect(calls.filter((call) => call.path === `/git/ref/heads/${input.branch}`)).toHaveLength(2)
    })

    it('rejects a retry branch with another parent before creating any review', async () => {
        parent = sha('b')
        await expect(service.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_candidate_branch_changed'
        })
        expect(calls.some((call) => call.path.startsWith('/pulls'))).toBe(false)
    })

    it('does not treat denied ref access as a missing branch', async () => {
        refForbidden = true
        await expect(service.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_request_failed',
            remoteStatus: 403
        })
        expect(calls.some((call) => call.path === '/git/refs')).toBe(false)
    })

    it('rejects closed unmerged reviews and reviews targeting a different branch', async () => {
        closed = true
        merged = false
        await expect(service.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_candidate_branch_changed'
        })
        closed = false
        base = 'other'
        await expect(service.resolveMergedRevision(connection, reference, head)).rejects.toMatchObject({
            code: 'git_change_request_mismatch'
        })
    })

    it('uses full review details to reuse an already merged candidate on retry', async () => {
        closed = true
        const candidate = await service.prepareCandidate(connection, input)
        expect(candidate.changeRequest.externalId).toBe('9')
        expect(calls.some((call) => call.path === '/pulls/9')).toBe(true)
        expect(calls.some((call) => call.path === '/pulls')).toBe(false)
    })

    it('rejects merged reviews when the evaluated head has drifted', async () => {
        await expect(service.resolveMergedRevision(connection, reference, input.baseCommit)).rejects.toMatchObject({
            code: 'git_reviewed_commit_not_merged'
        })
    })

    it('keeps the reviewed head and landed commit distinct for package comparison', async () => {
        const merged = await service.resolveMergedRevision(connection, reference, head)
        expect(merged).toBe(sha('b'))
        expect(merged).not.toBe(head)
    })

    it.each(['ahead', 'identical'])('accepts reachable publication status %s', async (status) => {
        comparison = status
        await expect(service.assertReachable(connection, sha('b'))).resolves.toBeUndefined()
    })

    it.each(['behind', 'diverged'])('rejects unreachable publication status %s', async (status) => {
        comparison = status
        await expect(service.assertReachable(connection, sha('b'))).rejects.toMatchObject({
            code: 'git_source_not_on_published_branch'
        })
    })

    it('rejects truncated trees and commits other than the requested revision', async () => {
        truncated = true
        await expect(service.readRevision(connection, input.baseCommit)).rejects.toMatchObject({
            code: 'git_tree_truncated'
        })
        truncated = false
        baselineSha = sha('b')
        await expect(service.readRevision(connection, input.baseCommit)).rejects.toMatchObject({
            code: 'git_commit_mismatch'
        })
    })

    it('rejects symlinks and corrupted blob contents', async () => {
        mode = '120000'
        const symlinks = await service.readRevision(connection, input.baseCommit)
        await expect(symlinks.readFile('scripts/run.sh')).rejects.toMatchObject({ code: 'git_regular_blob_required' })
        mode = '100755'
        blobContent = Buffer.from(bytes.toString().replace('original', 'tampered'))
        const corrupted = await service.readRevision(connection, input.baseCommit)
        await expect(corrupted.readFile('scripts/run.sh')).rejects.toMatchObject({ code: 'git_blob_mismatch' })
    })

    it('rejects credential-bearing or non-GitHub repository URLs before network access', async () => {
        for (const url of [
            'https://private-test-token@github.com/example/repo',
            'https://untrusted.example/example/repo'
        ])
            await expect(
                service.readRevision({ ...connection, options: { url } }, input.baseCommit)
            ).rejects.toMatchObject({ code: 'git_repository_invalid' })
        expect(global.fetch).not.toHaveBeenCalled()
    })

    it('never exposes remote errors or tokens through a failed request', async () => {
        global.fetch = jest.fn(async () => {
            throw new Error('private-test-token in fetch failure')
        })
        try {
            await service.readRevision(connection, input.baseCommit)
            throw new Error('Expected failure')
        } catch (error) {
            expect(error).toMatchObject({ code: 'git_request_failed' })
            expect(String(error)).not.toContain('private-test-token')
            expect(JSON.stringify(error)).not.toContain('private-test-token')
        }
    })
})
