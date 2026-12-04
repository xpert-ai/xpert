// Opt-in test against a disposable LOCAL Gitea repository. It creates and merges a PR.
// XPERT_GITEA_SMOKE_CONFIG points to a private fixture JSON file; never use a business repository.
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod/v3'
import { gitCommitSchema } from '@xpert-ai/contracts'
import { GiteaGitClient } from './gitea-git.client'
import { GiteaSkillSourceProvider } from '../../skill-repository/plugins/gitea/strategy'
import { skillSourceFixture } from '../../skill-repository/version-control/skill-source.test-fixture'

const configPath = process.env.XPERT_GITEA_SMOKE_CONFIG
const localSuite = configPath ? describe : describe.skip

localSuite('Gitea real repository acceptance', () => {
    it('discovers, installs, snapshots, retries, merges and proves published reachability', async () => {
        const parsed = z
            .object({
                id: z.string().uuid(),
                provider: z.literal('gitea'),
                baseCommit: gitCommitSchema,
                options: z.object({ url: z.string().url(), branch: z.string(), path: z.string() }),
                credentials: z.object({ token: z.string().min(1) })
            })
            .parse(JSON.parse(await readFile(configPath, 'utf8')))
        const config = {
            id: parsed.id,
            provider: parsed.provider,
            options: parsed.options,
            credentials: parsed.credentials,
            baseCommit: parsed.baseCommit
        }
        const url = new URL(config.options.url)
        expect(['127.0.0.1', 'localhost', '[::1]']).toContain(url.hostname)
        expect(url.username || url.password).toBe('')
        const fixture = await skillSourceFixture([GiteaGitClient, GiteaSkillSourceProvider])
        const directory = await mkdtemp(join(tmpdir(), 'gitea-smoke-'))
        try {
            const provider = fixture.registry.get('gitea')
            const repository = { ...config, name: 'Disposable skill fixture' }
            const skills = await provider.listSkills(repository)
            const skill = skills.find((item) => item.skillPath === 'converter')
            expect(skill).toBeDefined()
            const installed = await provider.installSkillPackage({ ...skill, repository }, directory)
            expect(await readFile(join(directory, installed, 'SKILL.md'), 'utf8')).toContain('Length converter')
            const revision = await fixture.service.readRevision(config, config.baseCommit)
            expect(
                Buffer.from((await revision.readFile('skills/converter/scripts/convert.py')).content).toString()
            ).toBe('print(1)\n')
            const updated = `print(100)\n# acceptance ${randomUUID()}\n`
            const current = await fixture.module.get(GiteaGitClient).inspect(config)
            const request = {
                baseCommit: current.commit,
                branch: `evolution/skills/${randomUUID()}`,
                message: 'Add centimeters',
                title: 'Synthetic skill feedback: centimeters',
                description: 'Local acceptance fixture only',
                files: [{ path: 'skills/converter/scripts/convert.py', content: updated }]
            }
            const [candidate, concurrent] = await Promise.all([
                fixture.service.prepareCandidate(config, request),
                fixture.service.prepareCandidate(config, request)
            ])
            expect(concurrent).toEqual(candidate)
            expect(await fixture.service.prepareCandidate(config, request)).toEqual(candidate)
            await expect(
                fixture.service.resolveMergedRevision(config, candidate.changeRequest, candidate.commit)
            ).rejects.toMatchObject({ code: 'git_reviewed_commit_not_merged' })
            await expect(fixture.service.assertReachable(config, candidate.commit)).rejects.toMatchObject({
                code: 'git_source_not_on_published_branch'
            })

            const api = `${url.origin}/api/v1/repos${url.pathname}`
            const response = await fetch(`${api}/pulls/${candidate.changeRequest.externalId}/merge`, {
                method: 'POST',
                redirect: 'error',
                signal: AbortSignal.timeout(30000),
                headers: { 'Content-Type': 'application/json', Authorization: `token ${config.credentials.token}` },
                body: JSON.stringify({
                    Do: 'merge',
                    head_commit_id: candidate.commit,
                    delete_branch_after_merge: false
                })
            })
            expect(response.ok).toBe(true)
            const merged = await fixture.service.resolveMergedRevision(
                config,
                candidate.changeRequest,
                candidate.commit
            )
            expect(merged).not.toBe(candidate.commit)
            await fixture.service.assertReachable(config, merged)
            await fixture.service.assertReachable(config, candidate.commit)
            const published = await fixture.service.readRevision(config, merged)
            expect(
                Buffer.from((await published.readFile('skills/converter/scripts/convert.py')).content).toString()
            ).toBe(updated)
        } finally {
            await fixture.module.close()
            jest.restoreAllMocks()
            await rm(directory, { recursive: true, force: true })
        }
    }, 120000)
})
