import { getQueueToken } from '@nestjs/bull'
import type { GitChangeRequest } from '@xpert-ai/contracts'
import {
    getTenantGlobalScopeKey,
    getDefaultTenantId,
    setDefaultTenantId,
    SKILL_SOURCE_PROVIDER,
    type ISkillSourceVersionControl,
    type GitRepositoryConnection,
    type GitCandidateInput
} from '@xpert-ai/plugin-sdk'
import { GithubGitClient } from '../../shared/git/github-git.client'
import { GitHubSkillSourceProvider } from '../plugins/github/strategy'
import { GITHUB_REQUEST_QUEUE } from '../plugins/github/github.constants'
import { ZipSkillSourceProvider } from '../plugins/zip/strategy'
import { skillSourceFixture, testSkillSource } from './skill-source.test-fixture'

const connection: GitRepositoryConnection = {
    id: '17e5961d-51b2-413c-a83a-36d6247215f1',
    provider: 'codeforge',
    options: {},
    credentials: {}
}
const reference: GitChangeRequest = {
    provider: connection.provider,
    repositoryId: connection.id,
    externalId: 'review-alpha',
    url: 'https://forge.example/reviews/alpha'
}
const candidate: GitCandidateInput = {
    baseCommit: 'a'.repeat(40),
    branch: 'changes/test',
    title: 'Example',
    message: 'Example',
    description: '',
    files: [{ path: 'run.sh', content: 'fixed' }]
}
const plugin = { kind: 'plugin' as const, pluginName: '@example/codeforge', scopeKey: 'org-a' }
const control = (): ISkillSourceVersionControl => ({
    kind: 'git',
    capabilities: { readRevision: true, writeCandidate: true, changeRequests: true, publicationReachability: true },
    readRevision: jest.fn(async (_connection, commit) => ({
        commit,
        readFile: jest.fn(async () => ({ content: Buffer.from('test'), executable: false }))
    })),
    prepareCandidate: jest.fn(async (_connection, input) => ({
        commit: 'b'.repeat(40),
        branch: input.branch,
        changeRequest: reference
    })),
    resolveMergedRevision: jest.fn(async () => 'c'.repeat(40)),
    assertReachable: jest.fn(async () => undefined)
})

describe('version control through the existing skill-source registry', () => {
    let fixture: Awaited<ReturnType<typeof skillSourceFixture>>
    beforeEach(async () => {
        fixture = await skillSourceFixture()
    })
    afterEach(async () => {
        await fixture.module.close()
        jest.restoreAllMocks()
    })

    it('routes a non-GitHub source through the existing registry for every operation', async () => {
        const git = control()
        const source = testSkillSource('codeforge', git)
        fixture.registry.upsert(source)
        const { service } = fixture
        expect(fixture.registry.get('codeforge')).toBe(source)
        expect((await service.readRevision(connection, candidate.baseCommit)).commit).toBe(candidate.baseCommit)
        const result = await service.prepareCandidate(connection, candidate)
        expect(result.changeRequest.externalId).toBe('review-alpha')
        expect(await service.resolveMergedRevision(connection, reference, result.commit)).toBe('c'.repeat(40))
        await service.assertReachable(connection, 'c'.repeat(40))
        expect(git.resolveMergedRevision).toHaveBeenCalledWith(connection, reference, 'b'.repeat(40))
        expect(git.assertReachable).toHaveBeenCalledWith(connection, 'c'.repeat(40))
    })

    it('honors plugin lifecycle updates and invalidates readers from the replaced implementation', async () => {
        const first = control(),
            second = control()
        const emit = (git: ISkillSourceVersionControl) =>
            fixture.bus.upsert(SKILL_SOURCE_PROVIDER, {
                instance: testSkillSource('codeforge', git, plugin),
                sourceId: 'test',
                sourceKind: 'plugin'
            })
        emit(first)
        const reader = await fixture.service.readRevision(connection, candidate.baseCommit)
        emit(second)
        await expect(reader.readFile('run.sh')).rejects.toMatchObject({ code: 'git_provider_changed' })
        await fixture.service.prepareCandidate(connection, candidate)
        expect(second.prepareCandidate).toHaveBeenCalledTimes(1)
        expect(first.prepareCandidate).not.toHaveBeenCalled()
    })

    it('stops new operations and existing readers after plugin removal', async () => {
        const git = control()
        fixture.bus.upsert(SKILL_SOURCE_PROVIDER, {
            instance: testSkillSource('codeforge', git, plugin),
            sourceId: 'test',
            sourceKind: 'plugin'
        })
        const reader = await fixture.service.readRevision(connection, candidate.baseCommit)
        fixture.bus.remove('org-a', plugin.pluginName, 'uninstall')
        expect(fixture.service.capabilities('codeforge').readRevision).toBe(false)
        await expect(fixture.service.prepareCandidate(connection, candidate)).rejects.toMatchObject({
            code: 'git_provider_not_supported'
        })
        await expect(reader.readFile('run.sh')).rejects.toMatchObject({ code: 'git_provider_not_supported' })
        expect(git.prepareCandidate).not.toHaveBeenCalled()
    })

    it('uses the current organization override without falling back past an unsupported source', async () => {
        const builtin = control(),
            organization = control()
        fixture.registry.upsert(testSkillSource('codeforge', builtin))
        fixture.registry.upsert(testSkillSource('codeforge', organization, plugin))
        fixture.registry.upsert(testSkillSource('codeforge', undefined, { ...plugin, scopeKey: 'org-b' }))
        await fixture.service.prepareCandidate(connection, candidate)
        expect(organization.prepareCandidate).toHaveBeenCalledTimes(1)
        fixture.scope('tenant-a', 'org-b')
        await expect(fixture.service.prepareCandidate(connection, candidate)).rejects.toMatchObject({
            code: 'git_capability_not_supported'
        })
        expect(builtin.prepareCandidate).not.toHaveBeenCalled()
    })

    it('isolates tenant-global plugins and resolves the fallback for the current tenant', async () => {
        const previousDefault = getDefaultTenantId()
        setDefaultTenantId('tenant-default')
        try {
            const tenantA = control(),
                tenantB = control()
            fixture.registry.upsert(
                testSkillSource('codeforge', tenantA, { ...plugin, scopeKey: getTenantGlobalScopeKey('tenant-a') })
            )
            fixture.registry.upsert(
                testSkillSource('codeforge', tenantB, { ...plugin, scopeKey: getTenantGlobalScopeKey('tenant-b') })
            )
            await fixture.service.prepareCandidate(connection, candidate)
            fixture.scope('tenant-b', 'org-b')
            await fixture.service.prepareCandidate(connection, candidate)
            expect(tenantA.prepareCandidate).toHaveBeenCalledTimes(1)
            expect(tenantB.prepareCandidate).toHaveBeenCalledTimes(1)
            fixture.scope('tenant-c', 'org-c')
            expect(fixture.service.capabilities('codeforge').readRevision).toBe(false)
            await expect(fixture.service.readRevision(connection, candidate.baseCommit)).rejects.toMatchObject({
                code: 'git_provider_not_supported'
            })
        } finally {
            setDefaultTenantId(previousDefault)
        }
    })

    it('uses namespaced source keys without a second Git-provider registration', async () => {
        const name = '@example/forge:gitlab'
        const git = {
            ...control(),
            prepareCandidate: jest.fn(async () => ({
                commit: 'b'.repeat(40),
                branch: candidate.branch,
                changeRequest: { ...reference, provider: name }
            }))
        }
        fixture.registry.upsert(testSkillSource(name, git))
        expect(
            (await fixture.service.prepareCandidate({ ...connection, provider: name }, candidate)).changeRequest
                .provider
        ).toBe(name)
        expect(git.prepareCandidate).toHaveBeenCalledTimes(1)
    })

    it.each(['readRevision', 'writeCandidate', 'changeRequests'] as const)(
        'rejects missing %s before any candidate write',
        async (capability) => {
            const git = control()
            fixture.registry.upsert(
                testSkillSource('codeforge', { ...git, capabilities: { ...git.capabilities, [capability]: false } })
            )
            await expect(fixture.service.prepareCandidate(connection, candidate)).rejects.toMatchObject({
                code: 'git_capability_not_supported'
            })
            expect(git.prepareCandidate).not.toHaveBeenCalled()
        }
    )

    it('supports a read-only source without requiring stub write/review methods', async () => {
        const reader = control().readRevision
        fixture.registry.upsert(
            testSkillSource('codeforge', {
                kind: 'git',
                capabilities: {
                    readRevision: true,
                    writeCandidate: false,
                    changeRequests: false,
                    publicationReachability: false
                },
                readRevision: reader
            })
        )
        await fixture.service.readRevision(connection, candidate.baseCommit)
        await expect(fixture.service.prepareCandidate(connection, candidate)).rejects.toMatchObject({
            code: 'git_capability_not_supported'
        })
        expect(reader).toHaveBeenCalledTimes(1)
    })

    it('rejects an incomplete extension even when its capability flags claim support', async () => {
        const git = control()
        fixture.registry.upsert(testSkillSource('codeforge', { ...git, resolveMergedRevision: undefined }))
        expect(fixture.service.capabilities('codeforge').changeRequests).toBe(false)
        await expect(fixture.service.prepareCandidate(connection, candidate)).rejects.toMatchObject({
            code: 'git_capability_not_supported'
        })
        expect(git.prepareCandidate).not.toHaveBeenCalled()
    })

    it('preserves a legacy provider without version control and the existing ZIP provider', async () => {
        const legacy = testSkillSource('legacy')
        fixture.registry.upsert(legacy)
        fixture.registry.upsert(new ZipSkillSourceProvider())
        const repository = { id: connection.id, name: 'Legacy', provider: 'legacy' }
        await expect(fixture.registry.get('legacy').listSkills(repository)).resolves.toEqual([])
        await expect(
            fixture.registry.get('legacy').installSkillPackage(
                {
                    repositoryId: connection.id,
                    skillId: 'example',
                    skillPath: 'example',
                    repository
                },
                '/fixture'
            )
        ).resolves.toBe('installed')
        await expect(fixture.registry.get('legacy').uninstallSkillPackage('/fixture')).resolves.toBeUndefined()
        expect(fixture.registry.get('file').canHandle('zip')).toBe(true)
        for (const provider of ['legacy', 'file']) {
            expect(fixture.service.capabilities(provider).writeCandidate).toBe(false)
            await expect(
                fixture.service.prepareCandidate({ ...connection, provider }, candidate)
            ).rejects.toMatchObject({ code: 'git_capability_not_supported' })
        }
    })

    it('rejects mismatched review references, symbolic refs and escaping edits before remote calls', async () => {
        const git = control()
        fixture.registry.upsert(testSkillSource('codeforge', git))
        for (const changed of [
            { ...reference, provider: 'github' },
            { ...reference, repositoryId: '27e5961d-51b2-413c-a83a-36d6247215f1' }
        ])
            await expect(
                fixture.service.resolveMergedRevision(connection, changed, candidate.baseCommit)
            ).rejects.toMatchObject({ code: 'git_change_request_mismatch' })
        await expect(fixture.service.readRevision(connection, 'main')).rejects.toMatchObject({
            code: 'git_input_invalid'
        })
        for (const files of [[{ path: '../escape', content: 'bad' }], [candidate.files[0], candidate.files[0]]])
            await expect(fixture.service.prepareCandidate(connection, { ...candidate, files })).rejects.toMatchObject({
                code: 'git_input_invalid'
            })
        expect(git.resolveMergedRevision).not.toHaveBeenCalled()
        expect(git.readRevision).not.toHaveBeenCalled()
        expect(git.prepareCandidate).not.toHaveBeenCalled()
    })

    it('discovers the existing GitHub provider with its explicitly injected version-control client', async () => {
        const module = await skillSourceFixture([
            GitHubSkillSourceProvider,
            GithubGitClient,
            { provide: getQueueToken(GITHUB_REQUEST_QUEUE), useValue: { add: jest.fn() } }
        ])
        try {
            const source = module.registry.get('github')
            expect(source).toBe(module.module.get(GitHubSkillSourceProvider))
            expect(source.versionControl).toBe(module.module.get(GithubGitClient))
            expect(module.service.capabilities('github').changeRequests).toBe(true)
        } finally {
            await module.module.close()
        }
    })
})
