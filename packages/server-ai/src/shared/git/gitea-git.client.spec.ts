import { GiteaApi, gitBlobSha } from './gitea-api'
import { GiteaGitClient } from './gitea-git.client'
import { GitProviderError } from './git-provider.error'
import type { GitRepositoryConnection } from '@xpert-ai/plugin-sdk'

const base = 'a'.repeat(40),
    head = 'b'.repeat(40),
    treeId = 'c'.repeat(40),
    changedTree = 'd'.repeat(40),
    merged = 'e'.repeat(40)
const branch = 'evolution/skills/11111111-1111-4111-8111-111111111111'
const connection: GitRepositoryConnection = {
    id: '11111111-1111-4111-8111-111111111111',
    provider: 'gitea',
    options: { url: 'http://localhost:3300/forge/team/skills.git', branch: 'main' },
    credentials: { token: 'secret-token' }
}
const entry = (path: string, content: string, mode = '100644') => ({
    path,
    sha: gitBlobSha(Buffer.from(content)),
    mode,
    type: 'blob',
    size: Buffer.byteLength(content)
})
const original = [entry('SKILL.md', 'old'), entry('scripts/run.sh', 'run', '100755'), entry('obsolete.txt', 'remove')]
const desired = [
    entry('SKILL.md', 'new'),
    entry('scripts/run.sh', 'updated', '100755'),
    entry('references/spec.md', 'rules')
]
const input = {
    baseCommit: base,
    branch,
    message: 'change',
    title: 'Improve skill',
    description: 'Feedback',
    files: [
        { path: 'SKILL.md', content: 'new' },
        { path: 'scripts/run.sh', content: 'updated' },
        { path: 'obsolete.txt', content: null },
        { path: 'references/spec.md', content: 'rules' }
    ]
}
const review = () => ({
    number: 7,
    html_url: 'http://localhost:3300/forge/team/skills/pulls/7',
    head: { sha: head, ref: branch, repo: { full_name: 'team/skills' } },
    base: { sha: base, ref: 'main', repo: { full_name: 'team/skills' } },
    state: 'open',
    merged: false,
    merge_commit_sha: null
})
const commit = (sha: string, tree: string, parents: string[]) => ({
    sha,
    commit: { tree: { sha: tree } },
    parents: parents.map((sha) => ({ sha }))
})
const tree = (sha: string, entries = original) => ({
    sha,
    tree: entries,
    page: 1,
    total_count: entries.length,
    truncated: false
})
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

describe('Gitea version control', () => {
    let fetchMock: jest.SpyInstance
    const client = new GiteaGitClient()
    beforeEach(() => {
        fetchMock = jest.spyOn(globalThis, 'fetch')
    })
    afterEach(() => jest.restoreAllMocks())

    function stub(existing = true, pr = review()) {
        fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
            const path = new URL(url).pathname.replace('/forge/api/v1/repos/team/skills', '')
            if (path === `/branches/${encodeURIComponent(branch)}`)
                return existing ? response({ commit: { id: head } }) : response({}, 404)
            if (path === `/branches/${encodeURIComponent(branch + '-base')}`) return response({ commit: { id: base } })
            if (path === `/git/commits/${base}`) return response(commit(base, treeId, []))
            if (path === `/git/commits/${head}`) return response(commit(head, changedTree, [base]))
            if (path === `/git/trees/${treeId}`) return response(tree(treeId))
            if (path === `/git/trees/${changedTree}`) return response(tree(changedTree, desired))
            if (path === '/contents') {
                existing = true
                return response({ commit: { sha: head } }, 201)
            }
            if (path === '/pulls' && init.method === 'POST') return response(pr, 201)
            if (path === '/pulls') return response(new URL(url).searchParams.get('page') === '1' ? [pr] : [])
            if (path === '/pulls/7') return response(pr)
            throw new Error(`Unexpected test path: ${path}`)
        })
    }

    it('uses the self-hosted origin and subpath, binds token and disables redirects', async () => {
        fetchMock.mockResolvedValue(response({ default_branch: 'trunk' }))
        expect(
            await new GiteaApi({
                ...connection,
                options: { url: 'http://localhost:3300/forge/team/skills.git' }
            }).branch()
        ).toBe('trunk')
        expect(fetchMock).toHaveBeenCalledWith(
            'http://localhost:3300/forge/api/v1/repos/team/skills',
            expect.objectContaining({
                redirect: 'error',
                headers: expect.objectContaining({ Authorization: 'token secret-token' })
            })
        )
    })

    it.each([
        'ftp://host/team/repo',
        'https://user:secret@host/team/repo',
        'https://host/team/repo?token=x',
        'https://host/team/repo#fragment',
        'https://host/team/%2e%2e/repo',
        'https://host/team/repo%2fother'
    ])('rejects ambiguous repository URL %s', (url) => {
        expect(() => new GiteaApi({ ...connection, options: { url } })).toThrow(GitProviderError)
    })

    it('reads all tree pages at one commit and verifies blob identity and executable mode', async () => {
        fetchMock
            .mockResolvedValueOnce(response(commit(base, treeId, [])))
            .mockResolvedValueOnce(response({ ...tree(treeId, [original[0]]), total_count: 2, truncated: true }))
            .mockResolvedValueOnce(response({ ...tree(treeId, [original[1]]), total_count: 2, page: 2 }))
            .mockResolvedValueOnce(
                response({ encoding: 'base64', content: Buffer.from('run').toString('base64'), size: 3 })
            )
        const result = await (await client.readRevision(connection, base)).readFile('scripts/run.sh')
        expect(Buffer.from(result.content).toString()).toBe('run')
        expect(result.executable).toBe(true)
    })

    it('rejects missing pages, unsafe entries and corrupted blobs', async () => {
        fetchMock.mockResolvedValue(response({ ...tree(treeId), total_count: 4 }))
        await expect(new GiteaApi(connection).tree(treeId)).rejects.toMatchObject({ code: 'git_tree_truncated' })
        fetchMock.mockResolvedValue(response({ ...tree(treeId), tree: [{ ...original[0], path: '../escape' }] }))
        await expect(new GiteaApi(connection).tree(treeId)).rejects.toMatchObject({ code: 'git_response_invalid' })
        fetchMock.mockResolvedValue(
            response({ encoding: 'base64', content: Buffer.from('bad').toString('base64'), size: 3 })
        )
        await expect(new GiteaApi(connection).blob(original[0])).rejects.toMatchObject({ code: 'git_blob_mismatch' })
        await expect(new GiteaApi(connection).blob({ ...original[0], mode: '120000' })).rejects.toMatchObject({
            code: 'git_regular_blob_required'
        })
    })

    it('reuses a fully identical candidate and PR without any remote writes', async () => {
        stub()
        const result = await client.prepareCandidate(connection, input)
        expect(result).toMatchObject({
            commit: head,
            branch,
            changeRequest: { provider: 'gitea', externalId: '7', repositoryId: connection.id }
        })
        expect(fetchMock.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
    })

    it('creates a candidate in one contents commit, preserving modes, deleting and creating files', async () => {
        stub(false)
        await client.prepareCandidate(connection, input)
        const call = fetchMock.mock.calls.find(([url]) => url.endsWith('/contents'))
        expect(JSON.parse(call[1].body)).toMatchObject({
            branch: branch + '-base',
            new_branch: branch,
            files: [
                { operation: 'update', path: 'SKILL.md', sha: original[0].sha },
                { operation: 'update', path: 'scripts/run.sh', sha: original[1].sha },
                { operation: 'delete', path: 'obsolete.txt', sha: original[2].sha },
                { operation: 'create', path: 'references/spec.md' }
            ]
        })
        expect(JSON.parse(call[1].body)).not.toHaveProperty('force_push')
    })

    it('pins the baseline branch to the requested SHA, even if main moved', async () => {
        stub(false)
        const normal = fetchMock.getMockImplementation()
        let seeded = false
        fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
            if (url.includes('/branches/') && url.includes('-base'))
                return seeded ? response({ commit: { id: base } }) : response({}, 404)
            if (url.endsWith('/branches')) {
                seeded = true
                expect(JSON.parse(String(init.body))).toEqual({ new_branch_name: branch + '-base', old_ref_name: base })
                return response({ name: branch + '-base' }, 201)
            }
            return normal(url, init)
        })
        await client.prepareCandidate(connection, input)
    })

    it('rejects an unrelated file changed in an existing candidate before creating any PR', async () => {
        stub()
        const normal = fetchMock.getMockImplementation()
        fetchMock.mockImplementation((url: string, init: RequestInit) =>
            url.includes(`/git/trees/${changedTree}`)
                ? response(tree(changedTree, [...desired, entry('unreviewed.txt', 'oops')]))
                : normal(url, init)
        )
        await expect(client.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_candidate_branch_changed'
        })
        expect(fetchMock.mock.calls.some(([url]) => url.includes('/pulls'))).toBe(false)
    })

    it.each([409, 422, 500])(
        'recovers a concurrent creation returning %s only after verifying its tree and parent',
        async (status) => {
            stub()
            const normal = fetchMock.getMockImplementation()
            let first = true
            fetchMock.mockImplementation((url: string, init: RequestInit) => {
                if (url.includes('/branches/') && !url.includes('-base') && first) {
                    first = false
                    return response({}, 404)
                }
                if (url.endsWith('/contents')) return response({}, status)
                return normal(url, init)
            })
            await expect(client.prepareCandidate(connection, input)).resolves.toMatchObject({ commit: head })
        }
    )

    it('recovers Gitea concurrent seed creation 500 without repeating the write', async () => {
        stub(false)
        const normal = fetchMock.getMockImplementation()
        let created = false
        fetchMock.mockImplementation((url: string, init: RequestInit) => {
            if (url.includes('/branches/') && url.includes('-base'))
                return created ? response({ commit: { id: base } }) : response({}, 404)
            if (url.endsWith('/branches')) {
                created = true
                return response({}, 500)
            }
            return normal(url, init)
        })
        await expect(client.prepareCandidate(connection, input)).resolves.toMatchObject({ commit: head })
        expect(
            fetchMock.mock.calls.filter(([url, init]) => url.endsWith('/branches') && init.method === 'POST')
        ).toHaveLength(1)
    })

    it('does not treat an unrecovered server failure as a successful candidate', async () => {
        stub(false)
        const normal = fetchMock.getMockImplementation()
        fetchMock.mockImplementation((url: string, init: RequestInit) =>
            url.endsWith('/contents') ? response({}, 500) : normal(url, init)
        )
        await expect(client.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_request_failed',
            remoteStatus: 500
        })
        expect(fetchMock.mock.calls.some(([url]) => url.includes('/pulls'))).toBe(false)
    })

    it.each(['parent', 'seed'])('rejects a changed %s without overwriting it', async (kind) => {
        stub(kind !== 'seed')
        const normal = fetchMock.getMockImplementation()
        fetchMock.mockImplementation((url: string, init: RequestInit) => {
            if (kind === 'parent' && url.includes(`/git/commits/${head}`))
                return response(commit(head, changedTree, [merged]))
            if (kind === 'seed' && url.includes('/branches/') && url.includes('-base'))
                return response({ commit: { id: merged } })
            return normal(url, init)
        })
        await expect(client.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_candidate_branch_changed'
        })
        expect(fetchMock.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
    })

    it('creates a PR after scanning all pages, and reuses a concurrently created PR', async () => {
        stub()
        const normal = fetchMock.getMockImplementation()
        let created = false
        fetchMock.mockImplementation((url: string, init: RequestInit) => {
            if (url.includes('/pulls?'))
                return response(created && new URL(url).searchParams.get('page') === '1' ? [review()] : [])
            if (url.endsWith('/pulls') && init.method === 'POST') {
                created = true
                return response({}, 409)
            }
            return normal(url, init)
        })
        await expect(client.prepareCandidate(connection, input)).resolves.toMatchObject({
            changeRequest: { externalId: '7' }
        })
        expect(fetchMock.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1)
    })

    it('does not stop at a short PR page and rejects duplicate matching reviews', async () => {
        stub()
        const normal = fetchMock.getMockImplementation()
        fetchMock.mockImplementation((url: string, init: RequestInit) => {
            if (url.includes('/pulls?')) {
                const page = new URL(url).searchParams.get('page')
                return response(page === '1' ? [review()] : page === '2' ? [{ ...review(), number: 8 }] : [])
            }
            return normal(url, init)
        })
        await expect(client.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_change_request_mismatch'
        })
        expect(fetchMock.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
    })

    it('rejects a closed unmerged PR rather than presenting it as a new candidate', async () => {
        stub(true, { ...review(), state: 'closed' })
        await expect(client.prepareCandidate(connection, input)).rejects.toMatchObject({
            code: 'git_candidate_branch_changed'
        })
    })

    it('reports the ancestry scan limit separately from an unreachable commit', async () => {
        fetchMock.mockImplementation((url: string) => {
            if (url.includes('/branches/')) return response({ commit: { id: '0'.repeat(40) } })
            const sha = new URL(url).pathname.split('/').pop()
            return response(commit(sha, treeId, [(parseInt(sha, 16) + 1).toString(16).padStart(40, '0')]))
        })
        await expect(client.assertReachable(connection, 'f'.repeat(40))).rejects.toMatchObject({
            code: 'git_ancestry_limit'
        })
        expect(fetchMock).toHaveBeenCalledTimes(1001)
    })

    it.each(['wrong-head', 'wrong-base', 'wrong-repo', 'not-merged'])('refuses merge receipt %s', async (reason) => {
        const pr = { ...review(), merged: true, merge_commit_sha: merged }
        if (reason === 'wrong-head') pr.head.sha = base
        if (reason === 'wrong-base') pr.base.ref = 'other'
        if (reason === 'wrong-repo') pr.base.repo.full_name = 'other/skills'
        if (reason === 'not-merged') pr.merged = false
        fetchMock.mockResolvedValue(response(pr))
        await expect(
            client.resolveMergedRevision(
                connection,
                { provider: 'gitea', repositoryId: connection.id, externalId: '7', url: pr.html_url },
                head
            )
        ).rejects.toBeInstanceOf(GitProviderError)
    })

    it('returns the actual merged revision separately from the reviewed candidate', async () => {
        const pr = { ...review(), merged: true, merge_commit_sha: merged }
        fetchMock.mockResolvedValue(response(pr))
        await expect(
            client.resolveMergedRevision(
                connection,
                { provider: 'gitea', repositoryId: connection.id, externalId: '7', url: pr.html_url },
                head
            )
        ).resolves.toBe(merged)
    })

    it('proves reachability through either merge parent and rejects disconnected history', async () => {
        fetchMock.mockImplementation((url: string) => {
            if (url.includes('/branches/')) return response({ commit: { id: merged } })
            if (url.includes(merged)) return response(commit(merged, changedTree, [base, head]))
            if (url.includes(base)) return response(commit(base, treeId, []))
            if (url.includes(head)) return response(commit(head, changedTree, [base]))
            throw new Error('Unexpected test path')
        })
        await expect(client.assertReachable(connection, head)).resolves.toBeUndefined()
        await expect(client.assertReachable(connection, 'f'.repeat(40))).rejects.toMatchObject({
            code: 'git_source_not_on_published_branch'
        })
        expect(fetchMock.mock.calls.some(([url]) => url.includes('/compare/'))).toBe(false)
    })

    it('sanitizes network, response and authentication errors', async () => {
        fetchMock.mockRejectedValue(new Error('secret-token'))
        await expect(new GiteaApi(connection).branchHead('main')).rejects.toMatchObject({ code: 'git_request_failed' })
        fetchMock.mockResolvedValue(response({ error: 'secret-token' }, 401))
        try {
            await new GiteaApi(connection).branchHead('main')
        } catch (error) {
            expect(JSON.stringify(error)).not.toContain('secret-token')
            expect(error).toMatchObject({ code: 'git_request_failed', remoteStatus: 401 })
        }
    })
})
