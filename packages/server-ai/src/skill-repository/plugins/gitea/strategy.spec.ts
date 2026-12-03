import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GiteaSkillSourceProvider } from './strategy'
import { GiteaGitClient } from '../../../shared/git/gitea-git.client'
import { gitBlobSha } from '../../../shared/git/gitea-api'
import { skillSourceFixture } from '../../version-control/skill-source.test-fixture'
import type { ISkillRepository } from '@xpert-ai/contracts'

const sha = 'a'.repeat(40),
    treeSha = 'b'.repeat(40)
const repository: ISkillRepository = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'skills',
    provider: 'gitea',
    options: { url: 'https://forge.example/team/skills', path: 'skills' }
}
const documents = [
    {
        path: 'skills/converter/SKILL.md',
        content: '---\nname: 长度换算\ndescription: >-\n  Convert lengths\n  precisely.\n---\nInstructions',
        mode: '100644'
    },
    { path: 'skills/converter/scripts/run.py', content: '#!/usr/bin/python3\nprint(1)', mode: '100755' },
    { path: 'outside/SKILL.md', content: 'Other', mode: '100644' }
]
const entries = documents.map((item) => ({
    ...item,
    type: 'blob',
    sha: gitBlobSha(Buffer.from(item.content)),
    size: Buffer.byteLength(item.content)
}))

describe('Gitea skill source', () => {
    let directory: string
    let fixture: Awaited<ReturnType<typeof skillSourceFixture>>
    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), 'gitea-provider-test-'))
        fixture = await skillSourceFixture([GiteaGitClient, GiteaSkillSourceProvider])
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
            const path = new URL(String(url)).pathname.replace('/api/v1/repos/team/skills', '')
            let value: unknown
            if (path === '') value = { default_branch: 'trunk' }
            else if (path === '/branches/trunk') value = { commit: { id: sha } }
            else if (path === `/git/commits/${sha}`) value = { sha, commit: { tree: { sha: treeSha } }, parents: [] }
            else if (path === `/git/trees/${treeSha}`)
                value = { sha: treeSha, tree: entries, page: 1, total_count: entries.length, truncated: false }
            else {
                const blob = entries.find((entry) => path === `/git/blobs/${entry.sha}`)
                if (!blob) throw new Error('Unexpected fixture URL')
                value = { encoding: 'base64', content: Buffer.from(blob.content).toString('base64'), size: blob.size }
            }
            return new Response(JSON.stringify(value), { status: 200 })
        })
    })
    afterEach(async () => {
        await fixture.module.close()
        jest.restoreAllMocks()
        await rm(directory, { recursive: true, force: true })
    })

    it('discovers the built-in provider and its version control via existing Nest registry', () => {
        const provider = fixture.registry.get('gitea')
        expect(provider).toBe(fixture.module.get(GiteaSkillSourceProvider))
        expect(provider.versionControl).toBe(fixture.module.get(GiteaGitClient))
        expect(fixture.service.capabilities('gitea')).toEqual({
            readRevision: true,
            writeCandidate: true,
            changeRequests: true,
            publicationReachability: true
        })
    })

    it('scans only the configured prefix and supports YAML metadata and default branch', async () => {
        const skills = await fixture.registry.get('gitea').listSkills(repository)
        expect(skills).toHaveLength(1)
        expect(skills[0]).toMatchObject({
            name: '长度换算',
            description: 'Convert lengths precisely.',
            skillPath: 'converter',
            repositoryId: repository.id
        })
        expect(skills[0].link).toContain(`/src/commit/${sha}/skills/converter/SKILL.md`)
    })

    it('installs one consistent revision, preserves executable mode, and uninstalls', async () => {
        const provider = fixture.registry.get('gitea')
        const [skill] = await provider.listSkills(repository)
        const path = join(directory, await provider.installSkillPackage({ ...skill, repository }, directory))
        expect(await readFile(join(path, 'SKILL.md'), 'utf8')).toBe(documents[0].content)
        expect((await stat(join(path, 'scripts/run.py'))).mode & 0o111).not.toBe(0)
        expect(await readdir(path)).toEqual(['SKILL.md', 'scripts'])
        await provider.uninstallSkillPackage(path)
        expect(await readdir(directory)).toEqual([])
    })

    it('rejects traversal and repository context mismatch before any network call', async () => {
        const provider = fixture.registry.get('gitea')
        const index = { repository, repositoryId: repository.id, skillId: 'converter', skillPath: '../outside' }
        await expect(provider.installSkillPackage(index, directory)).rejects.toMatchObject({
            code: 'git_repository_invalid'
        })
        await expect(
            provider.installSkillPackage({ ...index, skillPath: 'converter', repositoryId: 'other' }, directory)
        ).rejects.toMatchObject({ code: 'git_repository_invalid' })
        expect(fetch).not.toHaveBeenCalled()
    })

    it('rejects symlinks and removes the incomplete installation', async () => {
        const provider = fixture.module.get(GiteaSkillSourceProvider)
        const real = await provider.versionControl.inspect({
            id: repository.id,
            provider: 'gitea',
            options: repository.options,
            credentials: {}
        })
        jest.spyOn(provider.versionControl, 'inspect').mockResolvedValue({
            ...real,
            entries: [...entries, { path: 'skills/converter/escape', mode: '120000', type: 'blob', sha, size: 1 }]
        })
        await expect(
            provider.installSkillPackage(
                { repository, repositoryId: repository.id, skillId: 'converter', skillPath: 'converter' },
                directory
            )
        ).rejects.toMatchObject({ code: 'git_regular_blob_required' })
        expect(await readdir(directory)).toEqual([])
    })
})
