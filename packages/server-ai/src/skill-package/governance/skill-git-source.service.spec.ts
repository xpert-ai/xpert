import { type TestingModule } from '@nestjs/testing'
import { SkillGitSourceService } from './skill-git-source.service'
import { SkillRepositoryService } from '../../skill-repository/skill-repository.service'
import { type ISkillSourceVersionControl } from '@xpert-ai/plugin-sdk'
import { skillSourceFixture, testSkillSource } from '../../skill-repository/version-control/skill-source.test-fixture'
import { assembleSkillPackage } from './package-snapshot'

jest.mock('../../skill-repository/skill-repository.service', () => ({ SkillRepositoryService: class {} }))
const source = {
    repositoryId: '17e5961d-51b2-413c-a83a-36d6247215f1',
    commit: 'a'.repeat(40),
    skillPath: 'skills/example'
}
const dependencySource = { ...source, repositoryId: '27e5961d-51b2-413c-a83a-36d6247215f1', skillPath: 'shared' }
const requestId = '37e5961d-51b2-413c-a83a-36d6247215f1'
const reference = {
    provider: 'codeforge',
    repositoryId: source.repositoryId,
    externalId: 'review-alpha',
    url: 'https://forge.example/reviews/alpha'
}

describe('skill packaging with provider-independent Git operations', () => {
    let module: TestingModule, service: SkillGitSourceService, provider: ISkillSourceVersionControl
    let findRepository: jest.Mock
    const files = new Map<string, Buffer>()
    beforeEach(async () => {
        files.clear()
        files.set(
            'skills/example/.skill-package.json',
            Buffer.from(JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'] }))
        )
        files.set('skills/example/SKILL.md', Buffer.from('Example'))
        files.set('skills/example/private-test.json', Buffer.from('Not for runtime'))
        provider = {
            kind: 'git',
            capabilities: {
                readRevision: true,
                writeCandidate: true,
                changeRequests: true,
                publicationReachability: true
            },
            readRevision: jest.fn(async (_connection, commit) => ({
                commit,
                readFile: async (path) => {
                    const content = files.get(path)
                    if (!content) throw new Error('Missing fixture file')
                    return { content, executable: false }
                }
            })),
            prepareCandidate: jest.fn(async (_connection, input) => ({
                commit: 'b'.repeat(40),
                branch: input.branch,
                changeRequest: reference
            })),
            resolveMergedRevision: jest.fn(async () => 'c'.repeat(40)),
            assertReachable: jest.fn(async () => undefined)
        }
        findRepository = jest.fn(async (id) => ({
            provider: id === dependencySource.repositoryId ? 'archiveforge' : 'codeforge',
            options: {},
            credentials: {}
        }))
        const fixture = await skillSourceFixture([
            SkillGitSourceService,
            { provide: SkillRepositoryService, useValue: { findOneInOrganizationOrTenant: findRepository } }
        ])
        fixture.registry.upsert(testSkillSource('codeforge', provider))
        fixture.registry.upsert(testSkillSource('archiveforge', provider))
        module = fixture.module
        service = module.get(SkillGitSourceService)
    })
    afterEach(async () => {
        await module.close()
        jest.restoreAllMocks()
    })

    it('assembles only allowlisted runtime files with a non-GitHub provider', async () => {
        const bundle = await service.snapshot(source)
        expect([...bundle.files.keys()]).toEqual(['SKILL.md'])
        expect(bundle.manifest.source).toEqual(source)
        expect(findRepository).toHaveBeenCalledWith(source.repositoryId)
    })

    it('roots candidate edits in the skill directory and retains opaque review identity through merge', async () => {
        const candidate = await service.candidate(source, requestId, [{ path: 'scripts/run.sh', content: 'fixed' }])
        expect(candidate.changeRequest).toEqual(reference)
        expect(provider.prepareCandidate).toHaveBeenCalledWith(
            expect.objectContaining({ id: source.repositoryId, provider: 'codeforge' }),
            expect.objectContaining({ files: [{ path: 'skills/example/scripts/run.sh', content: 'fixed' }] })
        )
        expect((await service.mergedSource(candidate.source, candidate.changeRequest)).source.commit).toBe(
            'c'.repeat(40)
        )
        expect(await service.publishedSource(candidate.source)).toEqual(candidate.source)
        expect(provider.assertReachable).toHaveBeenCalledWith(
            expect.objectContaining({ id: source.repositoryId }),
            candidate.source.commit
        )
    })

    it('resolves each dependency through its own scoped repository and provider', async () => {
        files.set(
            'shared/.skill-package.json',
            Buffer.from(JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'] }))
        )
        files.set('shared/SKILL.md', Buffer.from('Dependency'))
        const dependency = await assembleSkillPackage(dependencySource, async (path) => ({
            content: files.get(`shared/${path}`)!,
            executable: false
        }))
        files.set(
            'skills/example/.skill-package.json',
            Buffer.from(
                JSON.stringify({
                    schemaVersion: 1,
                    runtimeFiles: ['SKILL.md'],
                    dependencies: [
                        { ...dependencySource, mountPath: 'deps/helper', packageHash: dependency.manifest.packageHash }
                    ]
                })
            )
        )
        const bundle = await service.snapshot(source)
        expect(bundle.files.get('deps/helper/SKILL.md')?.toString()).toBe('Dependency')
        expect(provider.readRevision).toHaveBeenCalledWith(
            expect.objectContaining({ id: dependencySource.repositoryId, provider: 'archiveforge' }),
            dependencySource.commit
        )
    })

    it('does not contact any Git provider when the scoped repository lookup denies access', async () => {
        findRepository.mockRejectedValue(new Error('repository access denied'))
        await expect(service.snapshot(source)).rejects.toThrow('repository access denied')
        expect(provider.readRevision).not.toHaveBeenCalled()
    })

    it('rejects escaping edits, LFS pointers and recursive dependencies', async () => {
        await expect(service.candidate(source, requestId, [{ path: '../escape', content: 'bad' }])).rejects.toThrow()
        expect(provider.prepareCandidate).not.toHaveBeenCalled()
        files.set('skills/example/SKILL.md', Buffer.from('version https://git-lfs.github.com/spec/v1\n'))
        await expect(service.snapshot(source)).rejects.toMatchObject({ code: 'skill_lfs_not_supported' })
        files.set(
            'skills/example/.skill-package.json',
            Buffer.from(
                JSON.stringify({
                    schemaVersion: 1,
                    runtimeFiles: ['SKILL.md'],
                    dependencies: [{ ...source, mountPath: 'loop', packageHash: 'a'.repeat(64) }]
                })
            )
        )
        files.set('skills/example/SKILL.md', Buffer.from('Example'))
        await expect(service.snapshot(source)).rejects.toMatchObject({ code: 'skill_dependency_cycle_or_depth' })
    })
})
